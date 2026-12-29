import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadSculta } from 'sculta-3d/edge';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const status = document.querySelector('#status');
let engine;

export async function boot() {
  const url = import.meta.resolve('./_framework/dotnet.js');
  const [{ dotnet }, cad] = await Promise.all([
    import(url), loadSculta(fetch(new URL('./sculta.wasm', import.meta.url)))
  ]);
  engine = cad;
  // 컴파일러는 사용자 코드를 실행하는 작업자에서만 쓰므로 화면 쪽에서는 받지 않는다.
  const runtime = await dotnet.withModuleConfig({
    onConfigLoaded: ({ resources }) => {
      resources.assembly = resources.assembly.filter(({ virtualPath }) => !virtualPath.startsWith('Microsoft.CodeAnalysis'));
    }
  }).create();
  const exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
  document.querySelector('#runtime').textContent = exports.Host.Runtime();
  return { exports, runtime };
}

// One session per shape: edits never share a part name or an undo history.
export function generate(code, format = 'glb') {
  const session = engine.createSession();
  try {
    const result = session.eval(code, { strict: true });
    if (!result.ok) throw new Error(result.text);
    return { bytes: session.exportBytes(format), parts: result.parts };
  } finally {
    session.free();
  }
}

export async function part(code) {
  const { bytes, parts } = generate(code);
  const { scene } = await loader.parseAsync(bytes.buffer, '');
  return { scene, solid: Object.values(parts).at(-1) };
}

export async function model(name) {
  return (await loader.loadAsync(`./models/${name}.glb`)).scene;
}

export function ready(message = '실행 준비 완료') {
  status.textContent = message;
  document.body.dataset.state = 'ready';
}

export function fail(error) {
  console.error(error);
  status.textContent = `불러오기 실패: ${error.message || error}`;
  document.body.dataset.state = 'error';
}
