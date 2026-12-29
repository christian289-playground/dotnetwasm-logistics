import { boot, ready, fail, model, part, generate } from './lab.js';
import { LineScene, LANE_COLORS } from './scene.js';
import { surfaceOf } from './measure.js';
import { drawChart } from './chart.js';
import { ControllerHost, Stopped } from './controller.js';
import { examples } from './examples.js';
import { Box3 } from 'three';

const $ = id => document.getElementById(id);
const DECISION_LIMIT = 5_000;
const TRIAL_LIMIT = 90_000;
const TRIAL_SECONDS = 600;

const PRODUCTS = [
  ['box_cardboard_a01', '대형 상자', 1], ['box_cardboard_b01', '정육면 상자', 1], ['box_cardboard_d01', '소형 상자', 2],
  ['drum_plastic_blue_a01', '파란 드럼', 3], ['container_recycle_green_a03', '초록 수거함', 3], ['bucket_utility_red_a01', '빨간 양동이', 4]
];
const COLORS = { Brown: '갈색', Red: '빨강', Blue: '파랑', Green: '초록', Yellow: '노랑', Neutral: '무채색' };
const FIELDS = { length: '길이', width: '폭', height: '높이', volume: '부피', color: '색' };

const SLIDERS = {
  run: [
    ['rate', '물품 공급', 6, 70, 1, v => `${v} 개/분`],
    ['speed', '벨트 속도', 0.3, 2, 0.05, v => `${v.toFixed(2)} m/s`],
    ['sensor', '센서 위치', 0.9, 4.3, 0.05, v => `첫 분기기 ${(4.4 - v).toFixed(2)} m 앞`],
    ['service', '레인 끝 작업 시간', 1, 12, 0.5, v => `${v.toFixed(1)} 초`]
  ],
  design: [
    ['beltWidth', '벨트 폭', 0.52, 0.9, 0.02, v => `${Math.round(v * 1000)} mm`],
    ['laneLength', '레인 길이', 1.4, 3.6, 0.1, v => `${v.toFixed(1)} m`],
    ['spacing', '분기기 간격', 1.4, 2.2, 0.1, v => `${v.toFixed(1)} m`],
    ['armThickness', '분기 팔 두께', 0.024, 0.08, 0.002, v => `${Math.round(v * 1000)} mm`],
    ['torque', '분기 모터 토크', 15, 160, 5, v => `${v} N·m`]
  ]
};

const defaults = () => ({
  speed: 0.8, rate: 26, service: 4.5, sensor: 2.8, seed: 7,
  beltWidth: 0.62, laneLength: 2.4, spacing: 1.7, armThickness: 0.044, torque: 60, armVolume: 0,
  mix: PRODUCTS.map(() => true), targets: PRODUCTS.map(([, , lane]) => lane),
  rules: [
    { field: 'color', op: 'ge', value: 0, color: 'Blue', lane: 3 },
    { field: 'color', op: 'ge', value: 0, color: 'Green', lane: 3 },
    { field: 'color', op: 'ge', value: 0, color: 'Red', lane: 4 },
    { field: 'length', op: 'ge', value: 500, color: 'Brown', lane: 1 }
  ],
  defaultLane: 2
});

let config = defaults();
let bridge;
let view;
let kinds;
let stats;
let parts = [];
let built = {};
let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let rate = 1;
let owed = 0;
let awaiting = false;    // 작업자의 판단을 기다리는 중
let busy = false;        // 작업자가 컴파일이나 시험을 하는 중
let halted = false;      // 사용자 코드가 멈춰 라인도 세운 상태
let driver = 'rules';
let session = 0;         // 초기화하거나 제어기를 바꾸면 늦게 온 판단을 버린다
let design = 0;
const solids = new Map();
const host = new ControllerHost();

const json = () => JSON.stringify({ ...config, kinds });
const element = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const options = (entries, selected) => entries.map(([value, text]) => new Option(text, value, false, String(value) === String(selected)));
const laneOptions = selected => options([1, 2, 3, 4].map(lane => [lane, `레인 ${lane}`]), selected);

// ---- 라인 실행 -----------------------------------------------------------

function drain() {
  while (owed > 0 && !awaiting && !halted && !(busy && driver === 'code')) {
    const slice = Math.min(owed, 1 / 30);
    const id = bridge.Advance(slice);
    owed -= slice;
    if (id) ask(id);
  }
}

async function ask(id) {
  awaiting = true;
  const mine = session;
  try {
    const { value, error, output } = await host.call({ type: 'decide', request: bridge.Request() }, DECISION_LIMIT);
    if (mine !== session) return;
    if (output) print(output);
    if (error) return halt('제어 코드에서 예외가 났습니다', error);
    bridge.Resolve(id, value);
    awaiting = false;
    drain();
  } catch (error) {
    if (mine === session) halt('제어 코드를 중지했습니다', error.message);
  }
}

function reset(warmup) {
  session++;
  awaiting = false;
  owed = 0;
  bridge.Reset(json(), driver === 'code' ? 0 : warmup);
  bridge.UseExternalController(driver === 'code');
  refresh();
}

function halt(title, detail) {
  halted = true;
  $('halt').hidden = false;
  $('halt').querySelector('strong').textContent = title;
  $('halt').querySelector('span').textContent = detail;
  codeState('error', `${title}: ${detail}`);
  updateDriver();
}

function drive(next) {
  driver = next;
  session++;
  awaiting = halted = false;
  $('halt').hidden = true;
  bridge.UseExternalController(next === 'code');
  updateDriver();
}

function updateDriver() {
  const label = $('driver');
  label.textContent = halted ? '라인 멈춤' : driver === 'code' ? '내 C#으로 제어 중' : '분기 조건으로 제어 중';
  label.dataset.level = halted ? 'bad' : driver === 'code' ? 'warn' : 'good';
  $('stop-code').disabled = !busy && (driver !== 'code' || halted);
}

function applyLive() {
  bridge.Apply(json());
  showArm();
}

/** 설계가 바뀌면 Sculta로 형상을 만들고, 그 부피를 넣어 C#이 팔 성능과 배치를 다시 계산한다. */
async function redesign(warmup) {
  const mine = ++design;
  const next = JSON.parse(bridge.Parts(json()));
  const made = await Promise.all(next.map(({ name, code }) => {
    if (solids.get(name)?.code !== code) solids.set(name, { code, result: part(code) });
    return solids.get(name).result;
  }));
  if (mine !== design) return;
  parts = next;
  built = Object.fromEntries(parts.map(({ name }, i) => [name, made[i]]));
  config.armVolume = built.arm.solid.volume;
  view.build(Object.fromEntries(Object.entries(built).map(([name, { scene }]) => [name, scene])), JSON.parse(bridge.Layout(json())), config);
  showArm();
  showPart();
  reset(warmup);
}

// ---- 상태 표시 -----------------------------------------------------------

const badges = LANE_COLORS.map((color, lane) => {
  const badge = element('div', { className: 'badge' }, element('span'), element('i'));
  badge.style.setProperty('--lane', color);
  badge.lane = lane;
  $('badges').append(badge);
  return badge;
});

function refresh() {
  stats = JSON.parse(bridge.Stats());
  const seconds = Math.floor(stats.time);
  $('clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('m-throughput').textContent = stats.throughput.toFixed(1);
  $('m-sorted').textContent = stats.sorted;
  $('m-done').textContent = stats.done;
  $('m-missed').textContent = stats.missed;
  $('m-rate').textContent = `${(stats.missRate * 100).toFixed(1)}%`;
  $('m-backlog').textContent = stats.backlog;
  $('m-transit').textContent = stats.transit.toFixed(1);
  const note = stats.rejected ? `${stats.bottleneck.note} · 폭 초과 반려 ${stats.rejected}개` : stats.bottleneck.note;
  if ($('bottleneck').textContent !== note) $('bottleneck').textContent = note;
  $('bottleneck').dataset.level = stats.rejected ? 'bad' : stats.bottleneck.level;
  for (const badge of badges) {
    const { queue, capacity, held } = stats.lanes[badge.lane];
    badge.firstChild.textContent = `레인 ${badge.lane + 1} · ${queue}/${capacity}`;
    badge.style.setProperty('--fill', `${Math.min(100, queue / capacity * 100)}%`);
    badge.dataset.held = held;
  }

  const reasons = Object.entries(stats.reasons).sort((a, b) => b[1] - a[1]);
  $('reasons').replaceChildren(...reasons.length ? reasons.map(([name, count]) => {
    const bar = element('i');
    bar.style.setProperty('--fill', `${count / stats.missed * 100}%`);
    return element('div', { className: 'reason' }, element('span', { textContent: name }), element('b', { textContent: `${count}개` }), bar);
  }) : [element('p', { className: 'hint', textContent: '아직 오분류가 없습니다.' })]);
  $('misses').replaceChildren(...stats.misses.toReversed().map(miss => element('li', {
    textContent: `${Math.floor(miss.time)}초 · ${miss.kind} · 레인 ${miss.target} 대신 ${miss.lane} · ${miss.reason}`
  })));
  drawChart($('chart'), stats.history);

  if (showRenderStats) {
    const { calls, triangles, ratio, shadow } = view.info();
    $('r-calls').textContent = `${calls}회`;
    $('r-triangles').textContent = `${triangles.toLocaleString('ko-KR')}개`;
    $('r-ratio').textContent = `${ratio.toFixed(2)}×`;
    $('r-shadow').textContent = shadow ? '켜짐' : '꺼짐';
  }
}

let showRenderStats = false;
new IntersectionObserver(([entry]) => {
  showRenderStats = entry.isIntersecting;
}).observe(document.querySelector('#notes .live'));

function showArm() {
  const { armMass, swing, deflection, window: slack } = JSON.parse(bridge.Layout(json()));
  $('arm').replaceChildren(...[
    ['분기 팔 무게', `${armMass.toFixed(2)} kg`], ['팔 동작 시간', `${swing.toFixed(2)} 초`],
    ['충돌 시 휨', `${(deflection * 1000).toFixed(1)} mm`], ['허용 위치 오차', `±${Math.round(slack * 1000)} mm`]
  ].map(([term, value]) => element('div', {}, element('dt', { textContent: term }), element('dd', { textContent: value }))));
}

let last = performance.now();
let refreshed = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min((now - last) / 1000, 0.25);
  last = now;
  if (playing) {
    owed = Math.min(owed + dt * rate, 0.25 * rate);
    drain();
  }
  if (now - refreshed > 200) {
    refreshed = now;
    refresh();
  }
  view.update(bridge.Frame(), stats, dt);
  view.render(dt);
  const { clientWidth, clientHeight } = $('view');
  for (const badge of badges) {
    const { x, y, visible } = view.labelAt(badge.lane);
    badge.hidden = !visible || x < 0 || x > 1 || y < 0 || y > 1;
    if (badge.hidden) continue;
    const half = badge.offsetWidth / 2;
    const left = Math.min(clientWidth - half - 6, Math.max(half + 6, x * clientWidth));
    badge.style.transform = `translate(${left}px, ${Math.max(52, y * clientHeight)}px) translate(-50%, -100%)`;
  }
}

// ---- 운영과 설계 ---------------------------------------------------------

function sliders(group, changed) {
  $(`${group}-sliders`).replaceChildren(...SLIDERS[group].map(([key, title, min, max, step, format]) => {
    const input = element('input', { type: 'range', id: key, min, max, step, value: config[key] });
    const output = element('output', { textContent: format(config[key]) });
    output.htmlFor = key;
    input.setAttribute('aria-valuetext', output.textContent);
    input.addEventListener('input', () => {
      config[key] = Number(input.value);
      output.textContent = format(config[key]);
      input.setAttribute('aria-valuetext', output.textContent);
      changed(key);
    });
    return element('label', { className: 'slider' }, title, output, input);
  }));
}

let designTimer;
function setupControls() {
  sliders('run', key => {
    if (key === 'sensor') view.setSensor(config.sensor);
    applyLive();
  });
  sliders('design', () => {
    clearTimeout(designTimer);
    designTimer = setTimeout(() => redesign(20).catch(fail), 160);
  });
  $('kinds').replaceChildren(...kinds.map((kind, i) => {
    const on = element('input', { type: 'checkbox', checked: config.mix[i], ariaLabel: `${kind.name} 공급` });
    on.addEventListener('change', () => { config.mix[i] = on.checked; applyLive(); });
    const swatch = element('i');
    swatch.style.background = `rgb(${kind.red} ${kind.green} ${kind.blue})`;
    const size = [kind.length, kind.width, kind.height].map(value => Math.round(value * 1000)).join('×');
    const target = element('select', { ariaLabel: `${kind.name} 목적지` }, ...laneOptions(config.targets[i]));
    target.addEventListener('change', () => { config.targets[i] = Number(target.value); applyLive(); });
    return element('li', {}, on, swatch,
      element('span', {}, kind.name, element('small', { textContent: `${size} mm · ${COLORS[kind.color]}` })), target);
  }));
  $('default-lane').replaceChildren(...laneOptions(config.defaultLane));
  showRules();
}

function showRules() {
  $('rules').replaceChildren(...config.rules.map((rule, i) => {
    const pick = (key, entries, label) => {
      const select = element('select', { ariaLabel: `${i + 1}번 조건 ${label}` }, ...options(entries, rule[key]));
      select.dataset.key = key;
      select.addEventListener('change', () => {
        rule[key] = key === 'lane' ? Number(select.value) : select.value;
        if (key === 'field') {
          rule.value = { length: 500, width: 300, height: 300, volume: 50 }[rule.field] ?? 0;
          showRules();
        }
        applyLive();
      });
      return select;
    };
    const cells = [pick('field', Object.entries(FIELDS), '항목')];
    if (rule.field === 'color') cells.push(pick('color', Object.entries(COLORS), '색'));
    else {
      const value = element('input', { type: 'number', min: 0, max: 2000, step: 'any', value: rule.value,
        ariaLabel: `${i + 1}번 조건 값(${rule.field === 'volume' ? 'L' : 'mm'})`, title: rule.field === 'volume' ? 'L' : 'mm' });
      value.addEventListener('input', () => {
        if (!value.checkValidity() || value.value === '') return;
        rule.value = Number(value.value);
        applyLive();
      });
      cells.push(pick('op', [['ge', '이상'], ['le', '이하']], '비교'), value);
    }
    const remove = element('button', { textContent: '×', ariaLabel: `${i + 1}번 조건 삭제` });
    remove.addEventListener('click', () => {
      config.rules.splice(i, 1);
      showRules();
      applyLive();
    });
    return element('li', {}, ...cells, pick('lane', [1, 2, 3, 4].map(lane => [lane, `레인 ${lane}`]), '레인'), remove);
  }));
  $('add-rule').disabled = config.rules.length >= 8;
}

function showPart() {
  const selected = parts.find(({ name }) => name === $('part').value) ?? parts.find(({ name }) => name === 'arm');
  $('part').replaceChildren(...options(parts.map(({ name, title }) => [name, title]), selected.name));
  $('part-code').textContent = selected.code;
  const { volume, watertight, faces } = built[selected.name].solid;
  $('part-info').textContent = `${(volume * 1000).toFixed(2)} L · 면 ${faces}개 · ${watertight ? '빈틈없음' : '열린 형상'}`;
  return selected;
}

function save(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  element('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---- C# 제어 -------------------------------------------------------------

function codeState(kind, text) {
  $('code-state').dataset.kind = kind;
  $('code-state').textContent = text;
}

function print(text) {
  const output = $('output');
  output.hidden = false;
  output.textContent = (output.textContent + text).slice(-6000);
  output.scrollTop = output.scrollHeight;
}

function setBusy(value) {
  busy = value;
  $('run-code').disabled = $('trial').disabled = value;
  updateDriver();
}

async function runCode() {
  const wasRunning = driver === 'code';
  $('diagnostics').hidden = true;
  $('output').hidden = true;
  $('output').textContent = '';
  setBusy(true);
  try {
    codeState('busy', '컴파일러 준비 중…');
    await host.prepare();
    codeState('busy', '컴파일 중…');
    const { ok, diagnostics } = await host.call({ type: 'compile', source: $('source').value }, 60_000);
    showDiagnostics(diagnostics);
    if (!ok) {
      codeState('error', wasRunning && !halted ? '컴파일 실패. 이전 코드가 계속 제어합니다.' : '컴파일 실패. 아래 진단을 확인하세요.');
      return;
    }
    const { error, output } = await host.call({ type: 'start' }, DECISION_LIMIT);
    if (output) print(output);
    if (error) {
      if (wasRunning) halt('제어기를 만들지 못했습니다', error);
      else codeState('error', error);
      return;
    }
    drive('code');
    codeState('ok', '적용했습니다. 지금부터 물품마다 이 코드를 부릅니다.');
  } catch (error) {
    if (wasRunning) halt('제어 코드를 중지했습니다', error.message);
    else codeState('error', error.message);
  } finally {
    setBusy(false);
  }
}

function stopCode() {
  const running = driver === 'code' && !halted;
  host.stop('직접 중지했습니다.');
  if (running && !halted) {
    session++;
    halt('제어 코드를 중지했습니다', '직접 중지했습니다.');
  }
}

function showDiagnostics(diagnostics) {
  $('diagnostics').hidden = !diagnostics.length;
  $('diagnostics').replaceChildren(...diagnostics.map(({ error, line, column, text }) => {
    const button = element('button', { textContent: `${line ? `${line}행 ${column}열 · ` : ''}${error ? '오류' : '경고'} ${text}` });
    button.dataset.error = error;
    button.addEventListener('click', () => {
      if (!line) return;
      const source = $('source');
      const offset = source.value.split('\n').slice(0, line - 1).reduce((sum, row) => sum + row.length + 1, 0) + column - 1;
      source.focus();
      source.setSelectionRange(offset, offset);
      source.scrollTop = (line - 3) * parseFloat(getComputedStyle(source).lineHeight);
    });
    return element('li', {}, button);
  }));
}

function setSource(text) {
  $('source').value = text;
  $('source').scrollTop = 0;
  updateGutter();
}

function updateGutter() {
  const count = $('source').value.split('\n').length;
  $('gutter').textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
  $('gutter').scrollTop = $('source').scrollTop;
}

async function trial() {
  setBusy(true);
  const row = (id, result) => {
    const cells = $(id).querySelectorAll('td');
    [`${(result.done / (TRIAL_SECONDS / 60)).toFixed(1)}/분`, `${(result.missRate * 100).toFixed(1)}%`, `${result.transit.toFixed(1)}초`]
      .forEach((text, i) => { cells[i].textContent = text; });
  };
  try {
    $('trial-state').textContent = '분기 조건 계산 중…';
    const request = { type: 'trial', config: json(), seconds: TRIAL_SECONDS };
    row('trial-rules', (await host.call({ ...request, user: false }, TRIAL_LIMIT)).value);
    if (driver !== 'code' || halted) {
      $('trial-state').textContent = '완료. C# 코드를 적용하면 함께 비교합니다.';
      return;
    }
    $('trial-state').textContent = '내 C# 계산 중…';
    const { value, error } = await host.call({ ...request, user: true }, TRIAL_LIMIT);
    if (error) $('trial-state').textContent = `내 C# 시험 실패: ${error}`;
    else {
      row('trial-code', value);
      $('trial-state').textContent = '완료. 같은 물품 순서로 비교했습니다.';
    }
  } catch (error) {
    $('trial-state').textContent = `시험 중단: ${error.message}`;
    // 작업자가 사라졌으므로 적용 중이던 코드도 더는 판단할 수 없다.
    if (error instanceof Stopped && driver === 'code' && !halted) halt('제어 코드를 중지했습니다', error.message);
  } finally {
    setBusy(false);
  }
}

// ---- 연결 ----------------------------------------------------------------

function selectTab(tab) {
  for (const other of document.querySelectorAll('[role=tab]')) {
    const on = other === tab;
    other.setAttribute('aria-selected', on);
    other.tabIndex = on ? 0 : -1;
    $(other.getAttribute('aria-controls')).hidden = !on;
  }
  // 컴파일러만 미리 준비한다. 사용자 코드는 적용을 눌러야 실행된다.
  if (tab.id === 'tab-code') {
    updateGutter();
    host.prepare().catch(error => { if (!busy) codeState('error', error.message); });
  }
}

function moveSensor(x) {
  const input = $('sensor');
  input.value = x;
  input.dispatchEvent(new Event('input'));
}

function setPlaying(value) {
  playing = value;
  $('play').textContent = value ? '일시 정지' : '재생';
  $('play').setAttribute('aria-pressed', value);
}

function connect() {
  const tabs = [...document.querySelectorAll('[role=tab]')];
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const next = tabs[(i + step + tabs.length) % tabs.length];
      selectTab(next);
      next.focus();
    });
  });
  for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => view.view(button.dataset.view));
  const rates = [...document.querySelectorAll('[data-rate]')];
  for (const button of rates) {
    button.addEventListener('click', () => {
      rate = Number(button.dataset.rate);
      for (const other of rates) other.setAttribute('aria-pressed', other === button);
    });
  }
  $('play').addEventListener('click', () => setPlaying(!playing));
  $('restart').addEventListener('click', () => reset(0));
  $('defaults').addEventListener('click', () => {
    if (busy) host.stop('초기화로 중지했습니다.');
    config = defaults();
    drive('rules');
    codeState('', '직접 적용할 때만 실행됩니다.');
    setSource(Object.values(examples)[0]);
    $('diagnostics').hidden = $('output').hidden = true;
    setupControls();
    setPlaying(true);
    redesign(40).then(() => view.view('all')).catch(fail);
  });
  $('to-rules').addEventListener('click', () => drive('rules'));
  $('view').addEventListener('keydown', event => {
    if (event.key === ' ') setPlaying(!playing);
    else if (event.key === 'ArrowLeft') moveSensor(config.sensor - 0.05);
    else if (event.key === 'ArrowRight') moveSensor(config.sensor + 0.05);
    else return;
    event.preventDefault();
  });

  $('add-rule').addEventListener('click', () => {
    config.rules.push({ field: 'height', op: 'ge', value: 300, color: 'Brown', lane: 1 });
    showRules();
    applyLive();
  });
  $('default-lane').addEventListener('change', event => {
    config.defaultLane = Number(event.target.value);
    applyLive();
  });
  $('rules-to-code').addEventListener('click', () => {
    setSource(bridge.RuleSource(json()));
    selectTab($('tab-code'));
    $('tab-code').focus();
  });

  $('part').addEventListener('change', showPart);
  $('drawing').addEventListener('click', () => {
    const { title, code } = showPart();
    const url = URL.createObjectURL(new Blob([generate(code, 'svg').bytes], { type: 'image/svg+xml' }));
    const dialog = $('blueprint');
    dialog.querySelector('h2').textContent = `${title} 도면`;
    dialog.querySelector('img').src = url;
    dialog.querySelector('img').alt = `${title}의 치수 도면`;
    dialog.addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
    dialog.showModal();
  });
  $('blueprint').querySelector('button').addEventListener('click', () => $('blueprint').close());
  for (const button of document.querySelectorAll('[data-format]')) {
    button.addEventListener('click', () => {
      const { name, code } = showPart();
      const { format } = button.dataset;
      save(generate(code, format).bytes, `${name}.${format}`, format === 'glb' ? 'model/gltf-binary' : 'application/octet-stream');
    });
  }

  $('example').append(...Object.keys(examples).map(name => new Option(name)));
  $('load-example').addEventListener('click', () => setSource(examples[$('example').value]));
  const source = $('source');
  source.addEventListener('input', updateGutter);
  source.addEventListener('scroll', () => { $('gutter').scrollTop = source.scrollTop; });
  source.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!busy) runCode();
    } else if (event.key === 'Tab' && !event.shiftKey && source.selectionStart === source.selectionEnd && !source.dataset.leave) {
      event.preventDefault();
      // 실행 취소 기록이 유지되도록 브라우저의 편집 명령으로 넣는다.
      document.execCommand('insertText', false, '    ');
    }
    // Esc 다음의 Tab은 들여쓰기 대신 다음 항목으로 이동한다.
    if (event.key === 'Escape') source.dataset.leave = '1';
    else delete source.dataset.leave;
  });
  $('run-code').addEventListener('click', runCode);
  $('stop-code').addEventListener('click', stopCode);
  $('trial').addEventListener('click', trial);
  $('legend').append(...[...LANE_COLORS.map((color, i) => [`레인 ${i + 1}`, color]), ['투입 대기', '#7d8499'], ['처리량(오른쪽 눈금)', '#f4f5fa']]
    .map(([text, color]) => {
      const item = element('span', { textContent: text });
      item.style.setProperty('--lane', color);
      return item;
    }));
  setSource(Object.values(examples)[0]);
}

try {
  view = new LineScene($('view'), { onSensor: moveSensor });
  const [{ exports }, pallet, ...models] = await Promise.all([boot(), model('pallet_block_a01'), ...PRODUCTS.map(([file]) => model(file))]);
  bridge = exports.Logistics.Bridge;
  kinds = models.map((root, i) => {
    const { positions, colors } = surfaceOf(root);
    return JSON.parse(bridge.Measure(PRODUCTS[i][1], positions, colors));
  });
  view.setKinds(models.map(root => {
    const box = new Box3().setFromObject(root, true);
    return { root, size: { min: box.min, center: box.getCenter(box.max.clone()), height: box.max.y - box.min.y } };
  }));
  view.setPallet(pallet);
  setupControls();
  connect();
  setPlaying(playing);
  await redesign(40);
  view.update(bridge.Frame(), stats, 0);
  view.render(0);
  requestAnimationFrame(tick);
  ready();
} catch (error) {
  fail(error);
}
