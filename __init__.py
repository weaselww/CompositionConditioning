"""Composition Conditioning for ComfyUI. Guide framing and lighting during sampling."""
import base64
import io
import json
import logging
import os
import numpy as np
import torch
import torch.nn.functional as F
import comfy.patcher_extension as pe
import folder_paths
from PIL import Image
from scipy import ndimage
from scipy.optimize import linear_sum_assignment

HORIZONTAL = {"nearest third": "nearest", "random": None, "left third": -1, "right third": 1, "none": 0}
VERTICAL = {"none": 0, "upper third": -1, "lower third": 1}


def shift(x, dx, dy, edge=False):
    """Sposta x [..., H, W] di dx, dy pixel di latent (+ = destra/giu'), arrotolando; con edge la striscia rientrata
    dall'altro lato ripete invece la colonna (o riga) che ha accanto."""
    for d, dim in ((dy, x.ndim - 2), (dx, x.ndim - 1)):
        if not d:
            continue
        x = torch.roll(x, d, dims=dim)
        if edge:
            n, L = abs(d), x.shape[dim]
            a = 0 if d > 0 else L - n  # dove comincia la striscia rientrata
            x.narrow(dim, a, n).copy_(x.narrow(dim, n if d > 0 else L - n - 1, 1).expand_as(x.narrow(dim, a, n)))
    return x


def strip_mask(x, dx, dy):
    """True sulle strisce rientrate dopo shift(x, dx, dy)."""
    m = torch.zeros(x.shape[-2:], dtype=torch.bool, device=x.device)
    if dy:
        m[slice(0, dy) if dy > 0 else slice(dy, None)] = True
    if dx:
        m[:, slice(0, dx) if dx > 0 else slice(dx, None)] = True
    return m


def pick(persons, faces):
    """Dove sta il soggetto, in [0, 1]. persons: [(area, cx, cy, x0, x1, y0, y1)] dalle maschere, faces: [(area, cx, cy)].
    Contano le persone grandi almeno meta' della piu' grande (la sposa si', la cassiera dietro no; i gemelli tutti e
    due); x e' il loro baricentro, y quello dei volti dentro i loro riquadri (il ghiaccio coi polpi sotto il
    pescivendolo passava per un volto), body la y del baricentro (per il bersaglio
    disegnato: una macchia sta dove sta il corpo). Senza persone (un costume da orso) i volti. Ritorna (x, y o None,
    body) o None."""
    big = lambda L: [p for p in L if p[0] >= max(q[0] for q in L) / 2]
    mean = lambda L, i: sum(p[0] * p[i] for p in L) / sum(p[0] for p in L)
    if persons:
        P = big(persons)
        on = [f for f in faces if any(p[3] <= f[1] <= p[4] and p[5] <= f[2] <= p[6] for p in P)]
        return mean(P, 1), mean(big(on), 2) if on else None, mean(P, 2)
    if faces:
        Fc = big(faces)
        return mean(Fc, 1), mean(Fc, 2), mean(Fc, 2)
    return None


def plan(where, horizontal, vertical, seed, W, H, target=None):
    """Spostamento (dx, dy) in pixel di latent, pari per la griglia delle patch. where = pick(...) o None: senza misura
    il soggetto e' supposto al centro e si sposta di 1/6 del lato. target (x, y) in [0, 1]: il centro della macchia
    disegnata, dove va il baricentro del soggetto (horizontal e vertical non contano)."""
    even = lambda v: 2 * round(v / 2)

    def to(v, t, L):
        if v is None or abs(t - v) < 0.04:
            return 0
        return max(-even(L / 3), min(even(L / 3), even((t - v) * L)))  # ponytail: mai piu' di 1/3 di striscia nuova

    if target is not None:
        x, y = (where[0], where[2]) if where else (0.5, 0.5)
        return to(x, target[0], W), to(y, target[1], H)
    side = horizontal if horizontal not in (None, "nearest") else (1 if seed % 2 else -1)  # "random": lo decide il seed
    if where is None:
        return side * even(W / 6), vertical * even(H / 6)
    x, y = where[:2]
    if horizontal == "nearest" and abs(x - 0.5) > 0.02:
        side = -1 if x < 0.5 else 1
    third = lambda v, s: (3 + s) / 6 if s else v  # -1 -> 1/3, +1 -> 2/3
    return to(x, third(x, side), W), to(y, third(y, vertical), H)


def axis(x, y, weight=1):
    """Long axis in image pixels, modulo half a turn. Round shapes have no heading."""
    xx, yy, xy = (np.sum(weight * v) for v in (x*x, y*y, x*y))
    # ponytail: reject near-circular silhouettes. Keypoints would be needed for ambiguous poses.
    if np.hypot(xx - yy, 2 * xy) <= .25 * (xx + yy):
        return None
    return .5 * np.arctan2(2 * xy, xx - yy)


def targets(mask, rotate=False):
    """Normalized center and area, plus the optional long axis of each mark."""
    if mask is None:
        return []
    m = mask.reshape(-1, *mask.shape[-2:])[0].detach().float().cpu().numpy()
    H, W = m.shape
    m = np.where(np.isfinite(m), m.clip(0, 1), 0)
    if not m.any():
        return []
    labels, _ = ndimage.label(m >= min(56 / 255, m.max() / 2))
    areas = np.bincount(labels.ravel(), weights=m.ravel())
    # Ignore tiny eraser remnants on the Pad, but keep single pixels on low-resolution masks.
    ids = np.flatnonzero(areas[1:] >= min(4, m.size / 4096) * m.max()) + 1
    if not len(ids):
        return []
    points = ndimage.center_of_mass(m, labels, ids)
    marks = [(x / max(W - 1, 1), y / max(H - 1, 1), areas[i] / m.size) for i, (y, x) in zip(ids, points)]
    if rotate:
        boxes = ndimage.find_objects(labels)
        for j, (i, (cy, cx)) in enumerate(zip(ids, points)):
            rows, cols = boxes[i - 1]
            y, x = np.nonzero(labels[rows, cols] == i)
            y, x = y + rows.start, x + cols.start
            heading = axis(x - cx, y - cy, m[y, x])
            if heading is not None:
                marks[j] += (heading,)
    return sorted(marks, key=lambda mark: -mark[2])


def place(den, people, marks, strength):
    """Move the largest detected people to the largest marks with minimum total travel."""
    H, W = den.shape[-2:]
    n = min(len(people), len(marks))
    people = sorted(people, key=lambda p: -p[0][0])[:n]
    cost = [[np.hypot((p[1] - x) * W, (p[2] - y) * H) for x, y, *_ in marks[:n]] for p, _ in people]
    _, order = linear_sum_assignment(cost)
    masks = torch.from_numpy(np.stack([m for _, m in people])).float()[:, None]
    masks = F.interpolate(masks, size=(H, W), mode="area")
    masks = F.max_pool2d(masks, 5, 1, 2)[:, 0]
    # Fill vacated pixels from the nearest background, then let the remaining steps refine them.
    changed = masks.amax(0) > .05
    if changed.all():
        return None
    iy, ix = ndimage.distance_transform_edt(changed.numpy(), return_distances=False, return_indices=True)
    result = den[..., iy, ix].float()
    changed = changed.to(den.device)
    y, x = torch.meshgrid(torch.arange(H, device=den.device), torch.arange(W, device=den.device), indexing="ij")
    for ((area, cx, cy, *_), mask), i, alpha in zip(people, order, masks):
        tx, ty, size, *heading = marks[i]
        # ponytail: bound linear scaling to preserve detail. Larger changes need another detection pass.
        scale = np.clip((size * mask.size / area) ** (strength / 2), .4, 1.4)
        # A cropped silhouette carries a straight image edge. Never paste it inside the frame.
        left, right, top, bottom = (bool((edge > .05).any()) for edge in (alpha[:, 0], alpha[:, -1], alpha[0], alpha[-1]))
        if (left and right) or (top and bottom):
            scale = max(scale, 1.)
        px = min(tx, cx * scale) if left else tx
        py = min(ty, cy * scale) if top else ty
        if right:
            px = max(px, 1 - (1 - cx) * scale)
        if bottom:
            py = max(py, 1 - (1 - cy) * scale)
        if n == 1 and sum((left, right, top, bottom)) >= 2 and (px != tx or py != ty):
            # A close-up pinned on several sides is safer to shift as a whole.
            return None
        tx, ty = px, py
        u, v = x / (W - 1) - tx, y / (H - 1) - ty
        if heading:
            ys, xs = np.nonzero(mask)
            if xs.min() == 0 or ys.min() == 0 or xs.max() == mask.shape[1]-1 or ys.max() == mask.shape[0]-1:
                logging.info("Composition Conditioning Shift: skipping tilt on a cropped person")
            else:
                source_axis = axis(xs - xs.mean(), ys - ys.mean())
                if source_axis is not None:
                    angle = (heading[0] - source_axis + np.pi/2) % np.pi - np.pi/2
                    # Inverse rotation in pixel space, otherwise widescreen frames shear.
                    c, s, ratio = float(np.cos(angle)), float(np.sin(angle)), (W - 1) / (H - 1)
                    u, v = c*u + s*v/ratio, c*v - s*u*ratio
                    logging.info(f"Composition Conditioning Shift: tilted person by {np.degrees(angle):+.1f} degrees")
        grid = torch.stack((u / scale + cx, v / scale + cy), -1) * 2 - 1
        source = torch.cat((den.float().reshape(-1, H, W), alpha[None].to(den.device)))
        warped = F.grid_sample(source[None], grid[None], align_corners=True)[0]
        result.lerp_(warped[:-1].reshape_as(den), warped[-1])
        changed |= warped[-1] > 0
    return result.to(den), changed


def measure(images):
    """Measure the first preview and keep each person's segmentation for local placement."""
    nets = _yolo()
    if nets is None:
        return None, []
    seg, face = nets
    images = images.reshape(-1, *images.shape[-3:])  # i VAE video danno [B, T, H, W, 3]
    a = (images[0].float().cpu().numpy()[:, :, ::-1] * 255).astype(np.uint8).copy()
    H, W = a.shape[:2]
    persons, faces, masks = [], [], []
    r = seg(a, conf=0.3, verbose=False, retina_masks=True)[0]
    if r.masks is not None:
        for m in (r.masks.data.cpu().numpy() > 0.5)[sure(r.boxes.conf)]:
            ys, xs = np.nonzero(m)
            if len(xs):
                masks.append(m)
                persons.append((len(xs), xs.mean() / (W - 1), ys.mean() / (H - 1), xs.min() / (W - 1), xs.max() / (W - 1), ys.min() / (H - 1), ys.max() / (H - 1)))
    fb = face(a, conf=0.3, verbose=False)[0].boxes
    for b in fb.xyxy.cpu().numpy()[sure(fb.conf)]:
        faces.append(((b[2] - b[0]) * (b[3] - b[1]), (b[0] + b[2]) / 2 / W, (b[1] + b[3]) / 2 / H))
    return pick(persons, faces), list(zip(persons, masks))


def sure(conf):
    """Quali riconoscimenti tenere: quelli sicuri almeno il 60% del piu' sicuro. Sulla previsione ancora sfocata il
    mucchio di sardine passava per una persona (0.37-0.50) e il ghiaccio coi polpi per un volto (0.34-0.38) accanto al
    pescivendolo (0.90 e 0.84), e il soggetto risultava gia' a destra (11/12/2026). Con meta' le sardine a 0.50 passavano."""
    conf = np.asarray(conf.cpu() if hasattr(conf, "cpu") else conf, dtype=np.float32).reshape(-1)
    return conf >= conf.max(initial=0) * 0.6


_NETS = {}


def _yolo():
    # ponytail: i due YOLO restano in memoria finche' gira ComfyUI (~100 MB); la misura vede solo persone e volti,
    # per altri soggetti (un'auto, un vaso) servirebbe un modello generico, e intanto vale "al centro"
    if "nets" not in _NETS:
        d = os.path.join(folder_paths.models_dir, "ultralytics")
        paths = os.path.join(d, "segm", "person_yolov8m-seg.pt"), os.path.join(d, "bbox", "face_yolov8m.pt")
        try:
            from ultralytics import YOLO  # opzionale: lo installa Impact Subpack
            if not all(map(os.path.exists, paths)):
                raise FileNotFoundError(" or ".join(paths))
            _NETS["nets"] = tuple(YOLO(p) for p in paths)
        except (ImportError, FileNotFoundError) as e:
            logging.warning(f"Composition Conditioning Shift: cannot measure the subject ({e}), assuming it is in the center")
            _NETS["nets"] = None
    return _NETS["nets"]


def resample(sigmas, s0):
    """La stessa curva di sigmas (stessi passi) ma da s0 a 0, come fa KSampler con denoise < 1."""
    sig = sigmas.float().cpu().numpy()
    idx = np.arange(len(sig))
    u = np.interp(s0, sig[::-1], idx[::-1])  # dove la curva vale s0
    return torch.from_numpy(np.interp(np.linspace(u, idx[-1], len(sig)), idx, sig)).to(sigmas)


def grain(img, seed):
    """Grana fine (luma 18/255 + colore 6/255): sulle macchie lisce, senza, il modello disegna un'illustrazione
    (10/12/2026: 3-4 su 5 a denoise 0.7; con la grana 5 foto su 5)."""
    g = torch.Generator().manual_seed(seed)
    n = torch.randn((*img.shape[:-1], 1), generator=g) * 18 / 255 + torch.randn(img.shape, generator=g) * 6 / 255
    return (img + n.to(img)).clamp(0, 1)


def sketch_start(model_wrap, sigmas, extra_args, noise, vae, sketch, strength):
    """img2img dallo schizzo con la grana, da strength del rumore in poi: ritorna (sigmas da li' in fondo, latent dello
    schizzo). Su Krea 2 Turbo 0.3 e' sigma 0.88, quasi il KSampler a denoise 0.7 delle prove (sigma 0.894: posizione
    rispettata 4 volte su 5, sempre foto); 0.5 (sigma 0.76) segue lo schizzo ma 2 su 5 vengono dipinte. Lo schizzo viene
    stirato alla misura del latent."""
    inner = model_wrap.inner_model
    s0 = float(inner.model_sampling.percent_to_sigma(strength))
    H, W = noise.shape[-2:]
    f = vae.spacial_compression_encode()
    img = F.interpolate(sketch[:1, :, :, :3].movedim(-1, 1).float(), size=(H * f, W * f), mode="bilinear", align_corners=False).movedim(1, -1)
    lat = inner.process_latent_in(vae.encode(grain(img, int(extra_args.get("seed") or 0))).to(noise.device))
    lat = lat.reshape(1, *noise.shape[1:]).expand_as(noise).to(noise.dtype)
    logging.info(f"Composition Conditioning Shift: starting from the sketch at sigma {s0:.3f}")
    return resample(sigmas, s0), lat


def make_wrapper(horizontal, vertical, when, vae, sketch=None, strength=0.3, marks=(), target_size=0.65):
    target = marks[0] if marks else None
    def wrapper(executor, model_wrap, sigmas, extra_args, callback, noise, latent_image, denoise_mask, disable_pbar):
        plain = lambda: executor(model_wrap, sigmas, extra_args, callback, noise, latent_image, denoise_mask, disable_pbar)
        inner = model_wrap.inner_model
        ms = inner.model_sampling
        shapes = getattr(inner, "latent_shapes", None)
        # ponytail: niente da fare con inpaint (la maschera vuole il latent originale) e con latent impacchettati (audio+video)
        if denoise_mask is not None or noise.ndim < 4 or (shapes and len(shapes) > 1):
            return plain()
        if sketch is not None:  # solo da rumore pieno: in img2img comanda gia' l'immagine
            if float(sigmas[0]) < float(ms.sigma_max) * 0.999 or strength <= 0:
                return plain()
            sigmas, latent_image = sketch_start(model_wrap, sigmas, extra_args, noise, vae, sketch, strength)
            plain = lambda: executor(model_wrap, sigmas, extra_args, callback, noise, latent_image, None, disable_pbar)
            if target is None:  # col solo schizzo la composizione e' la sua
                return plain()
        thr = float(ms.percent_to_sigma(when))
        k = next((i for i, s in enumerate(sigmas.tolist()) if s <= thr), 0)
        if sketch is not None:  # schizzo e bersaglio: si sposta dopo almeno un quarto dei passi. Al primo passo la figurina
            k = max(k, round((len(sigmas) - 1) / 4), 1)  # era ancora vaga: spostata, ne nasceva un'altra nella striscia nuova (11/12)
        # in img2img che parte gia' sotto la soglia la composizione viene dall'immagine
        if not 0 < k < len(sigmas) - 1 or (target is None and horizontal == 0 and vertical == 0):
            return plain()
        s = sigmas[k]
        t = torch.randn(1, 2, 2, 2, device=noise.device)  # il passaggio stato -> latent_image -> stato deve tornare identico
        if not torch.allclose(ms.noise_scaling(s, torch.zeros_like(t), ms.inverse_noise_scaling(s, t)), t, atol=1e-4):
            return plain()
        seed = int(extra_args.get("seed") or 0)
        total, last = len(sigmas) - 1, {}

        def cb(off):
            def f(i, denoised, x, _total):
                last["denoised"] = denoised
                if callback is not None:
                    callback(i + off, denoised, x, total)
            return f

        out = executor(model_wrap, sigmas[:k + 1], extra_args, cb(0), noise, latent_image, None, disable_pbar)
        x = ms.noise_scaling(s, torch.zeros_like(out), out)  # lo stato del sampler al passo k
        den = last.get("denoised", x)
        where, people = None, []
        if vae is not None:  # a risoluzione piena: dal latent dimezzato il VAE faceva una pelliccia a ghirigori e YOLO
            where, people = measure(vae.decode(inner.process_latent_out(den[:1])))
        H, W = noise.shape[-2:]
        g = torch.Generator().manual_seed((seed + 1) % (1 << 64))

        def resume(clean, changed, state):
            fresh = ms.noise_scaling(s, torch.randn(clean.shape, generator=g).to(clean), clean)
            state = torch.where(changed, fresh.to(state), state)
            # SDE and ancestral samplers recreate their noise generator on each call.
            # Replaying the first steps' noise amplifies texture outside the moved region.
            restart = dict(extra_args, seed=(seed + 2) % (1 << 64))
            return executor(model_wrap, sigmas[k:], restart, cb(k), torch.zeros_like(state), ms.inverse_noise_scaling(s, state), None, disable_pbar)

        if marks and people and (len(marks) > 1 or target_size > 0 or len(target) > 3) and min(H, W) > 1:
            placed = place(den, people, marks, target_size)
            if placed is not None:
                logging.info(f"Composition Conditioning Shift: placed {min(len(people), len(marks))} of {len(marks)} targets at step {k}/{total}")
                return resume(*placed, x)
        # non trovato con lo schizzo: e' gia' dove l'hai disegnato. Supposto al centro, la figurina del cielo enorme su
        # Moss veniva spinta fuori quadro con l'orizzonte (11/12/2026)
        dx, dy = (0, 0) if where is None and sketch is not None else plan(where, horizontal, vertical, seed, W, H, target)
        found = ("not found, " + ("left as in the sketch" if sketch is not None else "assumed in the center")) if where is None else f"at x {where[0]:.2f}" + ("" if where[1] is None else f", y {where[1]:.2f}")
        logging.info(f"Composition Conditioning Shift: subject {found}; shift at step {k}/{total} (sigma {float(s):.3f}) by {dx}, {dy} latent pixels")
        if not dx and not dy:  # gia' a posto: da capo senza spezzare, cosi' anche con i sampler a rumore (er_sde, ancestral)
            return plain()     # e' identica a senza nodo; costano k passi in piu', solo qui
        x0 = shift(den, dx, dy, edge=True)
        return resume(x0, strip_mask(x, dx, dy), shift(x, dx, dy))
    return wrapper


class RuleOfThirdsShift:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "horizontal": (list(HORIZONTAL), {"default": "nearest third", "tooltip": "Which third the subject goes to. nearest third: the one closest to where the model put it (without a VAE, same as random). random: chosen by the seed."}),
            "vertical": (list(VERTICAL), {"default": "none", "tooltip": "With a VAE, moves faces onto the upper/lower third (no faces, no move); without one, shifts by 1/6."}),
            "when": ("FLOAT", {"default": 0.3, "min": 0.01, "max": 0.9, "step": 0.01, "tooltip": "When to apply placement in the noise schedule. Earlier gives more time to redraw the person. Later can preserve tilt but leave seams. Ignored with a sketch alone."}),
        }, "optional": {
            "vae": ("VAE", {"tooltip": "The same VAE as your VAE Decode. Used to find the subject (people and faces) and to read the sketch."}),
            "target": ("MASK", {"tooltip": "Draw one separate mark per person and describe them in the prompt. Smaller marks suggest smaller people. Requires a VAE and person detection for separate placement and sizing. Otherwise the largest mark guides position only. Overrides horizontal and vertical."}),
            "sketch": ("IMAGE", {"tooltip": "A sketch in blobs of color, background included (Composition Conditioning Pad, or the Painter on a canvas with the image's proportions): the composition follows it and horizontal/vertical are ignored; when only matters with a target too. Needs the VAE."}),
            "sketch_strength": ("FLOAT", {"default": 0.3, "min": 0.0, "max": 0.95, "step": 0.05, "tooltip": "How far into the noise the sketch starts. Krea 2 Turbo 0.3: layout kept, photographic. Moss 0.1: at 0.3 and 0.15 it gives flat illustrations. Higher follows the sketch more and risks an illustration; lower lets the model do more of its own."}),
            "target_size": ("FLOAT", {"default": 0.65, "min": 0.0, "max": 1.0, "step": 0.05, "tooltip": "How strongly each mark controls the detected person's size. 0 keeps the original size. 1 follows the painted area most closely. Cropped people stay attached to the frame edge. Close-ups may shift without resizing."}),
            "target_rotation": ("BOOLEAN", {"default": False, "tooltip": "2D tilt. Rotate a tall target ellipse in the Pad to align a detected person to its long axis. Round marks and cropped people skip tilt."}),
        }}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "patch"
    CATEGORY = "advanced/model"
    DESCRIPTION = "Frame a subject on a third, position and tilt people with separate targets, or start from a sketch."

    def patch(self, model, horizontal, vertical, when, vae=None, target=None, sketch=None, sketch_strength=0.3, target_size=0.65, target_rotation=False):
        if sketch is not None and vae is None:
            raise ValueError("Composition Conditioning Shift: connect the VAE too to use a sketch")
        m = model.clone()
        m.add_wrapper_with_key(pe.WrappersMP.SAMPLER_SAMPLE, "rule_of_thirds_shift",
                               make_wrapper(HORIZONTAL[horizontal], VERTICAL[vertical], when, vae, sketch, sketch_strength, targets(target, target_rotation), target_size))
        return (m,)


def layer(url):
    """Un livello della tavola (data URL PNG) -> immagine RGBA, None se vuoto."""
    return Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1]))).convert("RGBA") if url else None


class RuleOfThirdsPad:
    """La tavola si disegna dentro il nodo (js/pad.js) e finisce nel widget nascosto drawing, salvato col workflow:
    {"aspect": "16:9", "paint": data URL PNG o "", "mask": data URL PNG o ""}."""
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"drawing": ("STRING", {"default": "", "tooltip": "Written by the pad in the node."})}}

    RETURN_TYPES = ("IMAGE", "MASK")
    RETURN_NAMES = ("sketch", "target")
    OUTPUT_TOOLTIPS = ("The color sketch on gray, for sketch. If you painted nothing it passes nothing, and the Shift works as without it.",
                       "One separate mark per person. Empty: the Shift uses horizontal/vertical.")
    FUNCTION = "read"
    CATEGORY = "advanced/model"
    DESCRIPTION = ("Turn Target on to draw separate marks with the brush, shapes or Fill. Smaller marks suggest smaller people. "
                   "Rotate a tall target ellipse and enable target_rotation in Shift for 2D tilt. Turn Target off to paint the sketch. "
                   "Right-click erases, Alt+click picks a color, drag or paste a photo to start from it.")

    def read(self, drawing):
        d = json.loads(drawing) if drawing.strip() else {}
        paint, mask = layer(d.get("paint")), layer(d.get("mask"))
        sketch = None  # ponytail: un'uscita None arriva come None all'ingresso opzionale sketch; un Preview Image li' si rompe
        if paint is not None:
            bg = Image.new("RGBA", paint.size, (128, 128, 128, 255))
            bg.alpha_composite(paint)
            sketch = torch.from_numpy(np.asarray(bg.convert("RGB"), dtype=np.float32) / 255)[None]
        target = torch.zeros(1, 64, 64) if mask is None else torch.from_numpy(np.asarray(mask.getchannel("A"), dtype=np.float32) / 255)[None]
        return (sketch, target)


WEB_DIRECTORY = "./js"
NODE_CLASS_MAPPINGS = {"RuleOfThirdsShift": RuleOfThirdsShift, "RuleOfThirdsPad": RuleOfThirdsPad}
NODE_DISPLAY_NAME_MAPPINGS = {"RuleOfThirdsShift": "Composition Conditioning Shift", "RuleOfThirdsPad": "Composition Conditioning Pad"}
