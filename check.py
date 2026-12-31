"""Run the Composition Conditioning checks without model weights."""
import base64, importlib.util, io, json, os, sys
from types import SimpleNamespace
import torch

DEV = "cuda" if torch.cuda.is_available() else "cpu"  # sulla GPU becca anche i tensori rimasti sulla CPU
QUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(QUI, "..", ".."))
from comfy.model_sampling import CONST, EPS
spec = importlib.util.spec_from_file_location("thirds", os.path.join(QUI, "__init__.py"))
t = importlib.util.module_from_spec(spec)
spec.loader.exec_module(t)

# shift: arrotola, o ripete il bordo, nei due versi e in verticale
r = torch.arange(12.).view(1, 1, 1, 12)
assert t.shift(r, 2, 0).flatten().tolist() == [10, 11] + list(range(10))
assert t.shift(r, -2, 0).flatten().tolist() == list(range(2, 12)) + [0, 1]
assert t.shift(r, 2, 0, edge=True).flatten().tolist() == [0, 0] + list(range(10))
assert t.shift(r, -2, 0, edge=True).flatten().tolist() == list(range(2, 12)) + [11, 11]
c = r.transpose(-1, -2)
assert torch.equal(t.shift(c, 0, -3, edge=True), t.shift(r, -3, 0, edge=True).transpose(-1, -2))
assert r.flatten().tolist() == list(range(12))  # l'originale non si tocca
m = t.strip_mask(torch.zeros(6, 12), -2, 1)
assert m[0].all() and m[1:, 10:].all() and not m[1:, :10].any()


class Flow(CONST):
    sigma_max = 1.0
    def percent_to_sigma(self, p): return 1.0 - p


class Eps(EPS):
    sigma_max = 14.6
    def percent_to_sigma(self, p): return 14.6 * (1.0 - p)


def prova(ms, sigmas, horizontal=1, vertical=0, seed=0, mask=None, when=0.2, vae=None, target=None):
    """Un finto KSAMPLER.sample: segna lo stato di partenza e i passi, non cambia niente."""
    chiamate, passi = [], []

    def executor(mw, sig, extra, cb, noise, latent, dmask, pbar):
        x = ms.noise_scaling(sig[0], noise, latent)
        chiamate.append((sig.clone(), x.clone(), extra["seed"]))
        for i in range(len(sig) - 1):
            cb(i, x, x, len(sig) - 1)
        return ms.inverse_noise_scaling(sig[-1], x)

    mw = SimpleNamespace(inner_model=SimpleNamespace(model_sampling=ms, latent_shapes=None, process_latent_out=lambda z: z))
    noise = torch.randn(1, 4, 24, 36, generator=torch.Generator().manual_seed(5)).to(DEV)
    sigmas = sigmas.to(DEV)
    mask = None if mask is None else mask.to(DEV)
    w = t.make_wrapper(horizontal, vertical, when, vae, marks=[target] if target else [])
    w(executor, mw, sigmas, {"seed": seed}, lambda i, d, x, n: passi.append((i, n)), noise, torch.zeros_like(noise), mask, True)
    return chiamate, passi


def spostato(ch, dx, dy):
    """La seconda meta' riparte dallo stato della prima spostato; la striscia rientrata invece e' nuova."""
    nuovo, arrotolato = ch[1][1], t.shift(ch[0][1], dx, dy)
    fuori = ~t.strip_mask(nuovo, dx, dy)
    return torch.allclose(nuovo[..., fuori], arrotolato[..., fuori], atol=1e-5) and not torch.allclose(nuovo, arrotolato, atol=1e-3)


dx, dy = 2 * round(36 / 12), 2 * round(24 / 12)
for ms, sig in ((Flow(), torch.linspace(1, 0, 9)), (Eps(), torch.tensor([14.6, 9, 5, 2.5, 1, 0.3, 0.]))):
    ch, passi = prova(ms, sig)
    k = len(ch[0][0]) - 1
    assert len(ch) == 2 and ch[1][0][0] == sig[k] and torch.equal(torch.cat([ch[0][0], ch[1][0][1:]]).cpu(), sig)
    assert sig[k] <= ms.percent_to_sigma(0.2) < sig[k - 1]
    assert ch[0][2] == 0 and ch[1][2] not in (0, 1)  # Restart with independent sampler noise.
    assert spostato(ch, dx, 0)
    assert [i for i, _ in passi] == list(range(len(sig) - 1)) and {n for _, n in passi} == {len(sig) - 1}
    assert spostato(prova(ms, sig, horizontal=0, vertical=-1)[0], 0, -dy)
    # inpaint, img2img sotto la soglia e niente da spostare: una chiamata sola
    assert len(prova(ms, sig, mask=torch.ones(1, 1, 24, 36))[0]) == 1
    assert len(prova(ms, sig[k:])[0]) == 1
    assert len(prova(ms, sig, horizontal=0)[0]) == 1
    # random: il lato dipende dal seed
    assert spostato(prova(ms, sig, horizontal=None, seed=2)[0], -dx, 0)
    assert spostato(prova(ms, sig, horizontal=None, seed=3)[0], dx, 0)

# pick: la sposa (grande) si', la cassiera dietro no, e il volto conta solo se sta sopra una persona tenuta
sposa, cassiera = (54332, .71, .5, .5, .95, .2, .95), (14397, .25, .4, .1, .35, .2, .7)
vicini = lambda a, b: a is not None and all(abs(u - v) < 1e-9 if u is not None else v is None for u, v in zip(a, b))
assert vicini(t.pick([sposa, cassiera], [(900, .6, .37), (800, .25, .35)]), (.71, .37))
assert vicini(t.pick([sposa], []), (.71, None, .5))
assert vicini(t.pick([sposa], [(900, .6, .37), (9000, .6, .97)]), (.71, .37))  # il "volto" sotto la persona non conta
x, y, corpo = t.pick([(45532, .3, .5, .15, .45, .1, .9), (46314, .6, .5, .45, .75, .1, .9)], [(1, .3, .2), (1, .6, .2)])  # i gemelli: il gruppo
assert abs(x - (.3 * 45532 + .6 * 46314) / (45532 + 46314)) < 1e-9 and abs(y - .2) < 1e-9 and abs(corpo - .5) < 1e-9
assert vicini(t.pick([], [(100, .36, .26), (10, .9, .5)]), (.36, .26, .26))  # l'orso: niente persona, il volto grande
assert t.pick([], []) is None

# plan: senza misura 1/6 dal centro; con la misura esattamente sul terzo, al massimo 1/3 di striscia nuova
W, H = 152, 104
assert t.plan(None, 1, -1, 0, W, H) == (26, -18) and t.plan(None, "nearest", 0, 3, W, H) == (26, 0)
assert t.plan((.36, .26), "nearest", 0, 0, W, H) == (0, 0)          # gia' sul terzo sinistro: fermo
assert t.plan((.71, None), "nearest", -1, 0, W, H) == (-6, 0)       # quasi sul destro; senza volti in verticale no
assert t.plan((.5, .18), "nearest", -1, 2, W, H) == (-26, 16)       # al centro: il seed (pari = sinistra); volto giu' al terzo
assert t.plan((.71, .5), None, 0, 2, W, H) == (-50, 0)              # random a sinistra da .71: tagliato a 1/3
assert t.plan((.71, .5), 0, 0, 2, W, H) == (0, 0)
# bersaglio disegnato: il baricentro del corpo va sul centro della macchia, horizontal/vertical non contano
assert t.plan((.5, .3, .6), 0, 0, 0, W, H, (.25, .7)) == (-38, 10)
assert t.plan((.5, .3, .6), 1, -1, 0, W, H, (.95, .62)) == (50, 0)       # tagliato a 1/3; in verticale gia' li'
assert t.plan(None, 1, 0, 0, W, H, (.3, .5)) == (-30, 0)                # senza misura: dal centro
m = torch.zeros(1, 10, 21); m[0, 2:5, 14:17] = 1                          # macchia attorno a x 15/20, y 3/9
assert vicini(t.targets(m)[0], (15 / 20, 3 / 9)) and not t.targets(torch.zeros(1, 4, 4)) and not t.targets(None)

# con il VAE: misura sulla previsione a risoluzione piena e spostamento del piano
vista = []
vae = SimpleNamespace(decode=lambda z: (vista.append(z.shape), torch.zeros(1, 1, 12, 18, 3))[1])
t.measure = lambda images: ((.6, None, .5), [])
for ms, sig in ((Flow(), torch.linspace(1, 0, 9)),):
    ch, _ = prova(ms, sig, horizontal="nearest", vae=vae)
    assert vista[-1] == (1, 4, 24, 36) and spostato(ch, t.plan((.6, None), "nearest", 0, 0, 36, 24)[0], 0)
    t.measure = lambda images: ((.34, None, .5), [])                         # gia' sul terzo: si rifa' tutto da capo, intero
    ch, _ = prova(ms, sig, horizontal="nearest", vae=vae)
    assert len(ch) == 2 and torch.equal(ch[1][0].cpu(), sig) and len(ch[0][0]) < len(sig)
    t.measure = lambda images: ((.5, .3, .5), [])                            # bersaglio: anche con horizontal none si sposta
    ch, _ = prova(ms, sig, horizontal=0, vae=vae, target=(.25, .5))
    assert spostato(ch, t.plan((.5, .3, .5), 0, 0, 0, 36, 24, (.25, .5))[0], 0) and t.plan((.5, .3, .5), 0, 0, 0, 36, 24, (.25, .5))[0] < 0

# schizzo: un img2img da strength del rumore, stessa curva e stessi passi, dalla codifica dello schizzo con la grana
sig = torch.linspace(1, 0, 9)
r = t.resample(sig, 0.5)
assert len(r) == 9 and abs(float(r[0]) - 0.5) < 1e-6 and float(r[-1]) == 0 and bool((r[1:] < r[:-1]).all())
img = torch.full((1, 16, 24, 3), 0.5)
assert torch.equal(t.grain(img, 7), t.grain(img, 7)) and not torch.equal(t.grain(img, 7), img) and float(t.grain(img, 7).std()) < 0.1
codificati = []
vae = SimpleNamespace(spacial_compression_encode=lambda: 2, decode=lambda z: torch.zeros(1, 1, 24, 36, 3),
                      encode=lambda px: (codificati.append(px.shape), torch.ones(1, 4, 1, px.shape[1] // 2, px.shape[2] // 2))[1])
schizzo = torch.rand(1, 50, 70, 3)
for ms in (Flow(), Eps()):
    chiamate = []
    def executor(mw, sigs, extra, cb, noise, latent, dmask, pbar):
        chiamate.append((sigs, latent))
        return latent
    mw = SimpleNamespace(inner_model=SimpleNamespace(model_sampling=ms, latent_shapes=None, process_latent_in=lambda z: z * 2, process_latent_out=lambda z: z))
    full = torch.tensor([float(ms.sigma_max), 0.6 * float(ms.sigma_max), 0.3 * float(ms.sigma_max), 0.])
    noise = torch.randn(2, 4, 1, 12, 18).to(DEV)
    w = t.make_wrapper(1, 0, 0.3, vae, schizzo, 0.5)
    w(executor, mw, full.to(DEV), {"seed": 1}, None, noise, torch.zeros_like(noise), None, True)
    (sigs, lat), = chiamate
    assert abs(float(sigs[0]) - ms.percent_to_sigma(0.5)) < 1e-4 and len(sigs) == 4 and float(sigs[-1]) == 0
    assert codificati[-1] == (1, 24, 36, 3) and lat.shape == noise.shape and bool((lat == 2).all())  # stirato al latent, poi process_latent_in
    w(executor, mw, full[1:].to(DEV), {"seed": 1}, None, noise, torch.zeros_like(noise), None, True)  # img2img: non lo tocca
    assert len(chiamate) == 2 and len(chiamate[1][0]) == 3 and not bool(chiamate[1][1].any())
    chiamate.clear()  # schizzo e bersaglio: prima la scena dallo schizzo, un passo dopo il soggetto sulla macchia
    t.measure = lambda images: ((.5, .3, .5), [])
    t.make_wrapper(1, 0, 0.3, vae, schizzo, 0.5, marks=[(.2, .5, .03)])(executor, mw, full.to(DEV), {"seed": 1}, None, noise, torch.zeros_like(noise), None, True)
    (s1, l1), (s2, l2) = chiamate
    assert len(s1) == 2 and abs(float(s1[0]) - ms.percent_to_sigma(0.5)) < 1e-4 and bool((l1 == 2).all())
    assert float(s2[0]) == float(s1[-1]) and len(s2) == 3 and float(s2[-1]) == 0
    dxs = t.plan((.5, .3, .5), 1, 0, 1, 18, 12, (.2, .5))[0]
    assert dxs < 0 and torch.allclose(l2[..., :dxs], l1[..., :dxs].to(l2)) and not torch.allclose(l2, l1.to(l2))  # la striscia a destra e' nuova
    chiamate.clear()  # soggetto non trovato: niente spostamento, da capo dallo schizzo (prima lo supponeva al centro)
    t.measure = lambda images: (None, [])
    t.make_wrapper(1, 0, 0.3, vae, schizzo, 0.5, marks=[(.2, .5, .03)])(executor, mw, full.to(DEV), {"seed": 1}, None, noise, torch.zeros_like(noise), None, True)
    (_, _), (s2, l2) = chiamate
    assert len(s2) == 4 and abs(float(s2[0]) - ms.percent_to_sigma(0.5)) < 1e-4 and bool((l2 == 2).all())
# misura: i riconoscimenti deboli accanto a uno sicuro non contano (le sardine prese per una persona)
assert t.sure(torch.tensor([0.9, 0.5, 0.56])).tolist() == [True, False, True] and t.sure([]).tolist() == []


# Pad: i livelli della tavola arrivano come data URL; colori su grigio -> sketch, alpha della macchia -> target
def url(img, fmt="PNG"):
    b = io.BytesIO()
    img.save(b, fmt)
    return f"data:image/{fmt.lower()};base64," + base64.b64encode(b.getvalue()).decode()
paint = t.Image.new("RGBA", (48, 32), (0, 0, 0, 0))
paint.paste((255, 0, 0, 255), (0, 0, 8, 32))  # una striscia rossa a sinistra
blob = t.Image.new("RGBA", (48, 32), (0, 0, 0, 0))
blob.paste((255, 48, 48, 255), (30, 20, 38, 28))  # una macchia in basso a destra
pad = t.RuleOfThirdsPad()
sk, tg = pad.read(json.dumps({"aspect": "3:2", "paint": url(paint), "mask": url(blob)}))
assert sk.shape == (1, 32, 48, 3) and sk[0, 5, 2].tolist() == [1, 0, 0] and abs(float(sk[0, 5, 40, 1]) - 128 / 255) < 1e-6
(cx, cy, area), = t.targets(tg)
assert tg.shape == (1, 32, 48) and abs(cx - 33.5 / 47) < 1e-6 and abs(cy - 23.5 / 31) < 1e-6
sk, tg = pad.read(json.dumps({"aspect": "3:2", "paint": url(paint.convert("RGB"), "JPEG"), "mask": ""}))  # una foto piena va in JPEG
assert sk.shape == (1, 32, 48, 3) and float(sk[0, 16, 2, 0]) > 0.9 and not t.targets(tg)
assert pad.read("")[0] is None and pad.read(json.dumps({"aspect": "1:1", "paint": "", "mask": ""}))[0] is None
assert abs(area - 64 / (48 * 32)) < 1e-6
blob.paste((255, 48, 48, 255), (6, 8, 10, 12))
_, tg = pad.read(json.dumps({"mask": url(blob)}))
marks = t.targets(tg.to(DEV))
assert len(marks) == 2 and marks[0][0] > .7 and marks[1][0] < .2 and marks[0][2] == 4 * marks[1][2]

# Two equally sized people, one small target on the left and a larger one on the right.
den = torch.zeros(1, 1, 1, 64, 96, device=DEV)
people = []
for left, value in [(28, 1), (60, 2)]:
    person = torch.zeros(64, 96, dtype=torch.bool)
    person[20:44, left:left + 8] = True
    den[..., person] = value
    people.append(((192, (left + 3.5) / 95, .5), person.numpy()))
placed, changed = t.place(den, people[::-1], marks, .65)
assert changed.device == den.device and placed.shape == den.shape
assert placed[0, 0, 0, 20, 15] > .9 and placed[0, 0, 0, 48, 68] > 1.9
assert not placed[..., 32, 32] and not placed[..., 32, 64]
assert (placed[..., :48] > .5).sum() < (placed[..., 48:] > 1).sum()
small, _ = t.place(den, people[:1], [marks[1]], .65)
large, _ = t.place(den, people[:1], [(marks[1][0], marks[1][1], area)], .65)
assert (small == 1).sum() < (large == 1).sum()

# A close-up cut at the top and right used to paste both frame edges into the scene.
crop = torch.zeros(64, 96, dtype=torch.bool)
crop[:52, 18:] = True
subject = ((int(crop.sum()), 56.5 / 95, 25.5 / 63), crop.numpy())
target = (.246, .499, .495)
assert t.place(den, [subject], [target], .65) is None
t.measure = lambda images: ((subject[0][1], None, subject[0][2]), [subject])
ch, _ = prova(Flow(), torch.linspace(1, 0, 9), vae=vae, target=target)
assert spostato(ch, *t.plan(t.measure(None)[0], 0, 0, 0, 36, 24, target))

# A single cropped edge stays attached even when shrinking. Test all four orientations.
for turns in range(4):
    part = torch.zeros(64, 64, dtype=torch.bool)
    part[24:, 20:44] = True
    part = part.rot90(turns)
    y, x = torch.where(part)
    person = ((int(part.sum()), float(x.float().mean()) / 63, float(y.float().mean()) / 63), part.numpy())
    z = part.to(DEV).float()[None, None]
    moved, _ = t.place(z, [person], [(.5, .5, .025)], 1.)
    assert moved.sum() < z.sum() and moved.rot90(-turns, (-2, -1))[0, 0, -1, 32] > .99
# Opposite inclinations must survive matching, even with no change in size.
y, x = t.np.indices((64, 96))
tilts = torch.tensor(((abs(y - 32) <= 11) & ((abs(2*x + y - 96) < 6) | (abs(2*x - y - 96) < 6))).astype("float32"))
angles = t.targets(tilts, True)
assert len(angles) == 2 and len(t.targets(tilts)[0]) == 3
rotated, _ = t.place(den, people[::-1], angles, 0)
for half, sign in zip(rotated[0, 0, 0].chunk(2, dim=1), (-1, 1)):
    ys, xs = torch.where(half > .5)
    slope = ((ys - 32)*(xs - xs.float().mean())).sum() / ((ys - 32)**2).sum()
    assert abs(float(slope) - sign*.5) < .09
assert t.targets(torch.ones(10, 10), True) == t.targets(torch.ones(10, 10))
assert torch.equal(t.place(z, [person], [(.5, .5, .025, 0.)], 1.)[0], moved)

print("ok")
