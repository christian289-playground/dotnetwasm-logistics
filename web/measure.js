import { meshesOf } from './scene.js';
import * as THREE from 'three';

const pixels = new Map();

function readTexture(texture) {
  if (!pixels.has(texture)) {
    const canvas = new OffscreenCanvas(256, 256);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(texture.image, 0, 0, 256, 256);
    pixels.set(texture, context.getImageData(0, 0, 256, 256).data);
  }
  return pixels.get(texture);
}

const wrap = value => Math.min(255, Math.floor((value - Math.floor(value)) * 256));

/** 모형의 삼각형과 표면 색을 버퍼로 묶는다. 크기와 색 계산은 C#이 한다. */
export function surfaceOf(root) {
  const meshes = meshesOf(root);
  const triangles = meshes.reduce((sum, { geometry }) => sum + geometry.index.count / 3, 0);
  const positions = new Float32Array(triangles * 9);
  const colors = new Uint8Array(triangles * 3);
  const uv = new THREE.Vector2();
  const tint = new THREE.Color();
  let triangle = 0;
  for (const { geometry, material } of meshes) {
    const { map } = material;
    const data = map && readTexture(map);
    const coords = map && geometry.attributes[map.channel ? `uv${map.channel}` : 'uv'];
    map?.updateMatrix();
    material.color.getRGB(tint, THREE.SRGBColorSpace);
    for (let i = 0; i < geometry.index.count; i += 3, triangle++) {
      let u = 0;
      let v = 0;
      for (let corner = 0; corner < 3; corner++) {
        const vertex = geometry.index.getX(i + corner);
        positions.set([geometry.attributes.position.getX(vertex), geometry.attributes.position.getY(vertex),
          geometry.attributes.position.getZ(vertex)], (triangle * 3 + corner) * 3);
        if (coords) {
          u += coords.getX(vertex) / 3;
          v += coords.getY(vertex) / 3;
        }
      }
      let rgb = [255, 255, 255];
      if (data) {
        uv.set(u, v).applyMatrix3(map.matrix);
        const at = (wrap(uv.y) * 256 + wrap(uv.x)) * 4;
        rgb = data.subarray(at, at + 3);
      }
      colors.set([rgb[0] * tint.r, rgb[1] * tint.g, rgb[2] * tint.b], triangle * 3);
    }
  }
  return { positions: new Uint8Array(positions.buffer), colors };
}
