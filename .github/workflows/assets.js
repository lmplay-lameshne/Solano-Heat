import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const FILES = {
  car: 'assets/car.glb', soldier: 'assets/soldier.glb', civilian: 'assets/civilian.glb', civilianLod: 'assets/civilian_lod.glb',
  day: 'assets/day.hdr', sunset: 'assets/sunset.hdr', night: 'assets/night.hdr',
  brick: 'assets/brick_diffuse.jpg', brickBump: 'assets/brick_bump.jpg', water: 'assets/waternormals.jpg'
};

export async function loadAssets(renderer, onProgress) {
  const gltf = new GLTFLoader(), hdr = new RGBELoader(), tex = new THREE.TextureLoader();
  gltf.register(parser => { parser.textureLoader = new THREE.TextureLoader(parser.options.manager); return { name: 'image-element-textures' }; });
  const out = {};
  let done = 0;
  const names = Object.keys(FILES);
  await Promise.all(names.map(async name => {
    const url = FILES[name];
    const loader = url.endsWith('.glb') ? gltf : url.endsWith('.hdr') ? hdr : tex;
    out[name] = await fetchWithRetry(loader, url);
    onProgress(++done / names.length);
  }));
  const pmrem = new THREE.PMREMGenerator(renderer);
  for (const name of ['day', 'sunset', 'night']) {
    const source = out[name];
    out[name] = pmrem.fromEquirectangular(source).texture;
    source.dispose();
  }
  pmrem.dispose();
  for (const t of [out.brick, out.brickBump, out.water]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
  out.brick.colorSpace = THREE.SRGBColorSpace;
  out.civilianLooks = clothingVariants(out.civilian, [null, 215, 355, 140, 275, 25]);
  out.civilian.animations = retarget(out.soldier, out.civilian, ['Idle', 'Walk', 'Run']);
  return out;
}

function clothingVariants(gltf, hues) {
  let base = null;
  gltf.scene.traverse(o => { if (o.isMesh && o.material.map) base = o.material.map; });
  const source = document.createElement('canvas');
  source.width = base.image.width; source.height = base.image.height;
  const ctx = source.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(base.image, 0, 0);
  const original = ctx.getImageData(0, 0, source.width, source.height);
  const color = new THREE.Color(), hsl = {};
  return hues.map(hue => {
    if (hue === null) return base;
    const data = new ImageData(new Uint8ClampedArray(original.data), source.width, source.height);
    for (let i = 0; i < data.data.length; i += 4) {
      color.setRGB(data.data[i] / 255, data.data[i + 1] / 255, data.data[i + 2] / 255, THREE.LinearSRGBColorSpace).getHSL(hsl, THREE.LinearSRGBColorSpace);
      if (hsl.h < 0.1 || hsl.h > 0.2 || hsl.s < 0.45) continue;
      color.setHSL(hue / 360, hsl.s * 0.8, hsl.l * 0.75, THREE.LinearSRGBColorSpace);
      data.data[i] = color.r * 255; data.data[i + 1] = color.g * 255; data.data[i + 2] = color.b * 255;
    }
    const canvas = document.createElement('canvas');
    canvas.width = source.width; canvas.height = source.height;
    canvas.getContext('2d').putImageData(data, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    Object.assign(texture, { flipY: base.flipY, colorSpace: base.colorSpace, wrapS: base.wrapS, wrapT: base.wrapT });
    return texture;
  });
}

// A stalled or dropped download is retried instead of leaving the loading bar stuck.
async function fetchWithRetry(loader, url, attempts = 3) {
  for (let i = 1; ; i++) {
    let timer;
    try {
      return await Promise.race([loader.loadAsync(url), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${url} timed out`)), 45000); })]);
    } catch (err) {
      if (i >= attempts) throw new Error(`could not download ${url}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

const boneName = n => n.replace(/^mixamorig:?/, '');

function retarget(source, target, clipNames) {
  const src = source.scene, dst = target.scene;
  const srcBones = new Map(), dstBones = [];
  src.traverse(o => { if (o.isBone) srcBones.set(boneName(o.name), o); });
  dst.traverse(o => { if (o.isBone && srcBones.has(boneName(o.name))) dstBones.push(o); });
  const mixer = new THREE.AnimationMixer(src);
  const tpose = source.animations.find(a => a.name === 'TPose');
  const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const worldQ = o => flip.clone().multiply(o.getWorldQuaternion(new THREE.Quaternion()));
  if (tpose) mixer.clipAction(tpose).play();
  mixer.update(0);
  src.updateMatrixWorld(true); dst.updateMatrixWorld(true);
  const srcRest = new Map(dstBones.map(b => [b, worldQ(srcBones.get(boneName(b.name))).invert()]));
  const dstRest = new Map(dstBones.map(b => [b, b.getWorldQuaternion(new THREE.Quaternion())]));
  const hipsDst = dstBones.find(b => boneName(b.name) === 'Hips'), hipsSrc = srcBones.get('Hips');
  const hipsRestSrc = hipsSrc.getWorldPosition(new THREE.Vector3());
  const hipsRestDst = hipsDst.getWorldPosition(new THREE.Vector3());
  const ratio = hipsRestDst.y / hipsRestSrc.y;
  const saved = dstBones.map(b => [b, b.quaternion.clone(), b.position.clone()]);
  const clips = clipNames.map(name => {
    const clip = source.animations.find(a => a.name === name);
    mixer.stopAllAction();
    mixer.clipAction(clip).reset().play();
    const frames = Math.max(2, Math.round(clip.duration * 30) + 1);
    const times = new Float32Array(frames);
    const rot = new Map(dstBones.map(b => [b, new Float32Array(frames * 4)]));
    const hips = new Float32Array(frames * 3);
    for (let f = 0; f < frames; f++) {
      times[f] = clip.duration * f / (frames - 1);
      mixer.setTime(Math.min(times[f], clip.duration - 1e-4));
      src.updateMatrixWorld(true);
      for (const b of dstBones) {
        const q = worldQ(srcBones.get(boneName(b.name))).multiply(srcRest.get(b)).multiply(dstRest.get(b));
        const parentQ = b.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
        b.quaternion.copy(parentQ.multiply(q));
        b.quaternion.toArray(rot.get(b), f * 4);
        b.updateMatrixWorld(true);
      }
      const bob = hipsSrc.getWorldPosition(new THREE.Vector3()).y - hipsRestSrc.y;
      const p = hipsRestDst.clone(); p.y += bob * ratio;
      hipsDst.parent.worldToLocal(p).toArray(hips, f * 3);
    }
    const tracks = dstBones.map(b => new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, rot.get(b)));
    tracks.push(new THREE.VectorKeyframeTrack(`${hipsDst.name}.position`, times, hips));
    return new THREE.AnimationClip(name, clip.duration, tracks);
  });
  mixer.stopAllAction();
  for (const [b, q, p] of saved) { b.quaternion.copy(q); b.position.copy(p); }
  return clips;
}
