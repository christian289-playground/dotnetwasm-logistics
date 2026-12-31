import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createSwitch } from '../silk/switch.js';

export const LANE_COLORS = ['#ffb454', '#b29aff', '#5ab8ff', '#ff7d8e'];
const HEADER = 13;
const FIELDS = 9;
const CAPACITY = 80;
const SLAT_PITCH = 0.1;
const ROLLER_PITCH = 0.12;
const PALLET_OFFSET = 1.15;
const RAIL_HEIGHT = 2;

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const scale = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const good = new THREE.Color('#2f8f78');
const warm = new THREE.Color('#e0a13c');
const hot = new THREE.Color('#ff5a52');

/** 모형 안의 메시마다 월드 좌표로 구운 형상과 재질을 돌려준다. */
export function meshesOf(root) {
  root.updateWorldMatrix(true, true);
  const meshes = [];
  root.traverse(node => {
    if (!node.isMesh) return;
    const geometry = node.geometry.clone();
    // 양자화된 정점은 변환을 구울 수 없으므로 실수로 바꾼다.
    for (const name of ['position', 'normal']) {
      const source = geometry.attributes[name];
      const target = new THREE.BufferAttribute(new Float32Array(source.count * 3), 3);
      for (let i = 0; i < source.count; i++) target.setXYZ(i, source.getX(i), source.getY(i), source.getZ(i));
      geometry.setAttribute(name, target);
    }
    geometry.deleteAttribute('tangent');
    geometry.applyMatrix4(node.matrixWorld);
    meshes.push({ geometry, material: node.material });
  });
  return meshes;
}

export class LineScene {
  #kinds = [];
  #line = new THREE.Group();
  #arms = [];
  #strips = [];
  #layout;
  #lastRead = 0;
  #flash = 0;
  #slow = 0;
  #ratio = Math.min(devicePixelRatio, 2);
  #view = 'all';

  constructor(canvas, { onSensor }) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.output = createSwitch(this.renderer);
    this.output.mount(document.querySelector('.intro'), () => {}); // The next frame is always on its way.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.renderer.shadowMap.enabled = true;
    this.renderer.setPixelRatio(this.#ratio);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color('#0d0f15');
    scene.fog = new THREE.Fog('#0d0f15', 22, 48);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.45;
    pmrem.dispose();

    const sun = this.sun = new THREE.DirectionalLight('#fff1dd', 2.7);
    sun.position.set(1, 11, 7);
    sun.target.position.set(5.5, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 8, bottom: -8, near: 1, far: 26 });
    const rim = new THREE.DirectionalLight('#7f8cff', 1.1);
    rim.position.set(14, 6, -9);
    scene.add(sun, sun.target, rim, new THREE.HemisphereLight('#8ea2d8', '#15161c', 0.5));

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90),
      new THREE.MeshStandardMaterial({ color: '#1c1f28', roughness: 0.85, metalness: 0 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const grid = new THREE.GridHelper(60, 60, '#2f3546', '#20242f');
    grid.position.y = 0.002;
    scene.add(floor, grid, this.#line);

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = 1.5;
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 36;
    this.controls.enableZoom = false;       // 페이지 스크롤을 막지 않도록 휠 확대는 Ctrl과 함께만 쓴다.
    canvas.style.touchAction = 'pan-y';
    canvas.addEventListener('wheel', event => { this.controls.enableZoom = event.ctrlKey || event.metaKey; }, { capture: true, passive: true });
    this.controls.addEventListener('start', () => { this.#view = null; });

    const ring = new THREE.RingGeometry(0.42, 0.5, 40).rotateX(-Math.PI / 2);
    this.missRings = this.#instances(ring, new THREE.MeshBasicMaterial({ color: '#ff4d4d', transparent: true, opacity: 0.9 }), CAPACITY);
    const cone = new THREE.ConeGeometry(0.09, 0.18, 4).rotateX(Math.PI);
    this.missMarks = this.#instances(cone, new THREE.MeshBasicMaterial({ color: '#ff6b62' }), CAPACITY);
    scene.add(this.missRings, this.missMarks);

    this.#dragSensor(onSensor);
    new ResizeObserver(() => this.#resize()).observe(canvas.parentElement);
  }

  #instances(geometry, material, count, shadow = false) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = shadow;
    return mesh;
  }

  setKinds(kinds) {
    this.#kinds = kinds.map(({ root, size }) => ({
      size,
      meshes: meshesOf(root).map(({ geometry, material }) => {
        geometry.translate(-size.center.x, -size.min.y, -size.center.z);
        const mesh = this.#instances(geometry, material, CAPACITY, true);
        this.scene.add(mesh);
        return mesh;
      })
    }));
  }

  setPallet(root) {
    this.pallets = meshesOf(root).map(({ geometry, material }) => {
      geometry.rotateY(Math.PI / 2);
      const mesh = this.#instances(geometry, material, 4, true);
      this.scene.add(mesh);
      return mesh;
    });
  }

  /** Sculta가 만든 부품을 C#이 계산한 자리에 놓는다. */
  build(parts, layout, config) {
    this.#layout = layout;
    this.config = config;
    this.#line.traverse(node => { if (node.isInstancedMesh) node.dispose(); });
    this.#line.clear();
    this.#strips = [];
    const solid = {};
    for (const [name, root] of Object.entries(parts)) {
      const { geometry, material } = meshesOf(root)[0];
      solid[name] = (count = 1) => this.#instances(geometry, material, count, true);
    }
    const put = (name, transforms, parent = this.#line) => {
      const mesh = solid[name](transforms.length);
      transforms.forEach(([x, y, z, yaw = 0], i) =>
        mesh.setMatrixAt(i, matrix.makeRotationY(yaw).setPosition(x, y, z)));
      parent.add(mesh);
      return mesh;
    };

    const w = config.beltWidth;
    const legs = Math.round(layout.end / 1.6);
    put('rail', [[0, 0, 0]]);
    put('leg', Array.from({ length: legs + 1 }, (_, i) => [0.2 + (layout.end - 0.4) * i / legs, 0, 0]));
    this.slats = put('slat', Array.from({ length: Math.floor(layout.end / SLAT_PITCH) }, () => [0, 0, 0]));
    put('portal', [[-0.2, 0, 0]]);
    this.feedLamp = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, w + 0.1), new THREE.MeshBasicMaterial());
    this.feedLamp.position.set(0.365, 1.42, 0);
    this.#line.add(this.feedLamp);
    this.gate = new THREE.Group();
    put('gate', [[0, 0, 0]], this.gate);
    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.12, 0.76),
      new THREE.MeshBasicMaterial({ color: '#63dfba', transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }));
    this.beam.position.y = 1.12;
    this.beam.rotation.y = Math.PI / 2;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.9, w + 0.8), new THREE.MeshBasicMaterial({ visible: false }));
    handle.position.y = 0.95;
    this.handle = handle;
    this.gate.add(this.beam, handle);
    this.#line.add(this.gate);

    this.#arms = layout.diverters.map((x, k) => {
      const side = this.#side(k);
      const arm = solid.arm();
      arm.position.set(x + 0.16, 0.8, -side * (w / 2 + 0.1));
      this.#line.add(arm);
      put('motor', [[x + 0.16, 0, -side * (w / 2 + 0.12)]]);
      return arm;
    });

    const rollers = Math.floor(config.laneLength / ROLLER_PITCH);
    LANE_COLORS.forEach((color, lane) => {
      const group = this.#lane(lane);
      put('lane', [[0, 0, 0]], group);
      put('leg', [[0.3, 0, 0], [config.laneLength - 0.25, 0, 0]], group);
      put('roller', Array.from({ length: rollers }, (_, i) => [ROLLER_PITCH * (i + 0.6), 0.745, 0]), group);
      put('gantry', [[config.laneLength, 0, 0]], group);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.035, 1.3), new THREE.MeshBasicMaterial({ color }));
      lamp.position.set(config.laneLength + 0.24, 1.96, 0);
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(config.laneLength, w + 0.5).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: good, transparent: true, opacity: 0.3, depthWrite: false }));
      strip.position.set(config.laneLength / 2, 0.006, 0);
      const zone = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 1.22).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, depthWrite: false }));
      zone.position.set(config.laneLength + PALLET_OFFSET, 0.005, 0);
      group.add(lamp, strip, zone);
      this.#strips.push(strip);
      this.#line.add(group);
    });
    this.grippers = put('gripper', LANE_COLORS.map(() => [0, 0, 0]));
    this.rods = this.#instances(new THREE.CylinderGeometry(0.022, 0.022, 1, 16).translate(0, 0.5, 0),
      new THREE.MeshStandardMaterial({ color: '#c9d0dc', metalness: 0.9, roughness: 0.25 }), 4, true);
    this.#line.add(this.rods);
    this.setSensor(config.sensor);
    if (this.#view) this.view(this.#view);
  }

  setSensor(x) { this.gate.position.x = x; }

  #side(lane) { return lane === 1 ? -1 : 1; }

  #lane(lane) {
    const group = new THREE.Group();
    if (lane === 3) group.position.x = this.#layout.end;
    else {
      const side = this.#side(lane);
      group.position.set(this.#layout.diverters[lane], 0, side * (this.config.beltWidth / 2 + 0.05));
      group.rotation.y = -side * Math.PI / 2;
    }
    group.updateMatrixWorld();
    return group;
  }

  /** 레인 끝에서 along만큼 떨어진 월드 좌표. */
  #station(lane, along, y) {
    const { diverters, end } = this.#layout;
    const p = this.config.laneLength + along;
    return lane === 3 ? position.set(end + p, y, 0)
      : position.set(diverters[lane], y, this.#side(lane) * (p + this.config.beltWidth / 2 + 0.05));
  }

  update(frame, stats, dt) {
    const [travel] = frame;
    for (let i = 0; i < this.slats.count; i++) {
      this.slats.setMatrixAt(i, matrix.makeTranslation(i * SLAT_PITCH + travel % SLAT_PITCH, 0.759, 0));
    }
    this.slats.instanceMatrix.needsUpdate = true;
    this.#arms.forEach((arm, k) => { arm.rotation.y = -this.#side(k) * frame[1 + k] * Math.PI / 4; });

    this.feedLamp.material.color.lerpColors(good, hot, Math.min(1, stats.backlog / 5));
    if (frame[12] !== this.#lastRead) {
      this.#lastRead = frame[12];
      this.#flash = 1;
    }
    this.#flash = Math.max(0, this.#flash - dt * 3);
    this.beam.material.opacity = 0.16 + this.#flash * 0.5;

    const counts = this.#kinds.map(() => 0);
    const held = LANE_COLORS.map((_, lane) => this.#station(lane, -0.3, 1.45).clone());
    let missed = 0;
    for (let at = HEADER; at < frame.length; at += FIELDS) {
      const kind = frame[at + 1];
      const [x, y, z, yaw, state, lane, wrong] = frame.slice(at + 2, at + FIELDS);
      const { size, meshes } = this.#kinds[kind];
      const shrink = state === 4 ? 1 - smooth((frame[3 + lane] - 0.7) / 0.3) : 1;
      position.set(x, y, z);
      matrix.compose(position, rotation.setFromAxisAngle(UP, yaw), scale.setScalar(Math.max(shrink, 0.001)));
      for (const mesh of meshes) mesh.setMatrixAt(counts[kind], matrix);
      counts[kind]++;
      if (state === 3) held[lane - 1].set(x, y + size.height, z);
      if (wrong) {
        this.missRings.setMatrixAt(missed, matrix.makeTranslation(x, y + 0.012, z));
        this.missMarks.setMatrixAt(missed++, matrix.makeTranslation(x, y + size.height + 0.22, z));
      }
    }
    this.#kinds.forEach(({ meshes }, kind) => meshes.forEach(mesh => {
      mesh.count = counts[kind];
      mesh.instanceMatrix.needsUpdate = true;
    }));
    for (const mesh of [this.missRings, this.missMarks]) {
      mesh.count = missed;
      mesh.instanceMatrix.needsUpdate = true;
    }

    held.forEach((point, lane) => {
      const yaw = lane === 3 ? 0 : Math.PI / 2;
      this.grippers.setMatrixAt(lane, matrix.makeRotationY(yaw).setPosition(point));
      this.rods.setMatrixAt(lane, matrix.makeScale(1, RAIL_HEIGHT - point.y - 0.1, 1).setPosition(point.x, point.y + 0.1, point.z));
      const leaving = frame[4 + lane];
      this.#station(lane, PALLET_OFFSET + smooth(leaving) * 1.8, 0);
      matrix.compose(position, rotation.setFromAxisAngle(UP, yaw), scale.setScalar(Math.max(0.001, 1 - smooth((leaving - 0.7) / 0.3))));
      for (const mesh of this.pallets) mesh.setMatrixAt(lane, matrix);
      const { occupancy, blocked } = stats.lanes[lane];
      const { color, opacity } = this.#strips[lane].material;
      if (occupancy < 0.6) color.lerpColors(good, warm, occupancy / 0.6);
      else color.lerpColors(warm, hot, Math.min(1, (occupancy - 0.6) / 0.3 + blocked * 4));
      this.#strips[lane].material.opacity = opacity + ((frame[8 + lane] ? 0.8 : 0.28 + occupancy * 0.25) - opacity) * Math.min(1, dt * 6);
    });
    for (const mesh of [this.grippers, this.rods, ...this.pallets]) mesh.instanceMatrix.needsUpdate = true;
  }

  render(dt) {
    this.controls.update();
    this.output.render(this.scene, this.camera);
    // 그래픽 장치가 없는 환경에서도 계산이 밀리지 않도록 화질을 단계적으로 낮춘다.
    this.#slow = dt > 0.05 ? this.#slow + 1 : Math.max(0, this.#slow - 1);
    if (this.#slow > 12 && this.#ratio > 0.5) {
      this.#slow = 0;
      this.#ratio = Math.max(0.5, Math.min(1, this.#ratio) * 0.7);
      this.renderer.setPixelRatio(this.#ratio);
      if (this.#ratio <= 0.5) this.sun.castShadow = false;
    }
  }

  /** 마지막 프레임의 렌더링 상태. */
  info() {
    const { calls, triangles } = this.output.info;
    return { calls, triangles, ratio: this.#ratio, shadow: this.sun.castShadow };
  }

  /** 레인 이름표를 붙일 화면 좌표. */
  labelAt(lane) {
    this.#station(lane, 0.24, 2.35).project(this.camera);
    return { x: (position.x + 1) / 2, y: (1 - position.y) / 2, visible: position.z < 1 };
  }

  view(name) {
    this.#view = name;
    const { diverters, end } = this.#layout;
    const w = this.config.beltWidth;
    const reach = this.config.laneLength + w / 2 + 1.75;
    const far = end + this.config.laneLength + 1.75;
    const { sensor } = this.config;
    const portrait = this.camera.aspect < 1.15;
    const line = [[-0.8, 0, 0.6], [-0.8, 1.5, -0.6], [far, 0, 0.7], [far, 0, -0.7], [far - 1.6, 2.4, 0],
      ...diverters.flatMap((x, k) => [-0.6, 0.6].flatMap(side => [
        [x + side, 0, this.#side(k) * reach], [x + side, 2.4, this.#side(k) * (reach - 1.6)]]))];
    const views = {
      all: [line, portrait ? [-0.95, 0.95, 0.75] : [-0.42, 0.66, 0.9]],
      sensor: [[[sensor - 1, 0.5, 0], [sensor + 1, 0.5, 0], [sensor, 0.3, w], [sensor, 1.7, -w]], [-0.75, 0.6, 1]],
      sorter: [[[diverters[0] - 0.9, 0.6, 0], [diverters[0] + 1.3, 0.6, 0], [diverters[0], 0.6, 1.5], [diverters[0], 1.4, -w]], [-0.75, 0.95, 0.9]],
      top: [line, [0, 1, 0.001]]
    };
    const [points, direction] = views[name];
    const { camera, controls: { target } } = this;
    const away = new THREE.Vector3(...direction).normalize();
    target.set(0, 0, 0);
    for (const point of points) target.add(position.set(...point).divideScalar(points.length));
    // 모든 점이 화면을 채우도록 거리와 중심을 번갈아 맞춘다.
    let distance = 14;
    for (let i = 0; i < 12; i++) {
      camera.position.copy(target).addScaledVector(away, distance);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const seen = new THREE.Box2();
      for (const point of points) seen.expandByPoint(position.set(...point).project(camera));
      const half = Math.tan(camera.fov * Math.PI / 360) * distance;
      target.add(position.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar((seen.min.x + seen.max.x) / 2 * half * camera.aspect));
      target.add(position.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar((seen.min.y + seen.max.y) / 2 * half));
      distance *= Math.max((seen.max.x - seen.min.x) / 1.88, (seen.max.y - seen.min.y) / 1.74);
    }
    camera.position.copy(target).addScaledVector(away, distance);
    this.controls.update();
  }

  #resize() {
    const { clientWidth, clientHeight } = this.canvas.parentElement;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    if (this.#layout && this.#view) this.view(this.#view);
  }

  #dragSensor(onSensor) {
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane(UP, -1);
    const pointer = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const aim = event => {
      const box = this.canvas.getBoundingClientRect();
      pointer.set((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2);
      ray.setFromCamera(pointer, this.camera);
    };
    let offset = null;
    this.canvas.addEventListener('pointerdown', event => {
      if (!this.handle) return;
      aim(event);
      if (!ray.intersectObject(this.handle).length || !ray.ray.intersectPlane(plane, hit)) return;
      offset = this.gate.position.x - hit.x;
      this.controls.enabled = false;
      this.canvas.setPointerCapture(event.pointerId);
    }, { capture: true });
    this.canvas.addEventListener('pointermove', event => {
      if (!this.handle) return;
      aim(event);
      if (offset === null) {
        this.canvas.style.cursor = ray.intersectObject(this.handle).length ? 'ew-resize' : 'grab';
      } else if (ray.ray.intersectPlane(plane, hit)) onSensor(hit.x + offset);
    });
    const release = () => {
      offset = null;
      this.controls.enabled = true;
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
  }
}

function smooth(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}
