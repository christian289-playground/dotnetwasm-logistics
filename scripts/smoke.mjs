import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verify } from './browser.mjs';
import { compareRenderers } from './renderers.mjs';

await verify(async page => {
  const number = async id => parseFloat(await page.textContent(id));
  const tab = name => page.getByRole('tab', { name }).click();
  const slide = (id, value) => page.locator(id).fill(String(value));
  // 지정한 수만큼 새로 끝날 때까지 기다린다.
  const finish = async count => {
    const target = await number('#m-done') + count;
    await page.waitForFunction(goal => Number(document.querySelector('#m-done').textContent) >= goal, target, { timeout: 120000 });
  };
  const state = kind => page.waitForSelector(`#code-state[data-kind=${kind}]`, { timeout: 120000 });
  const apply = async code => {
    await page.fill('#source', code);
    await page.click('#run-code');
  };
  const controller = body => `public class Test : Controller
{
    public override int Route(Parcel item, LineState line) { ${body} }
}`;

  // 첫 장면: 실제 모형에서 잰 크기와 색, 미리 흐르고 있는 라인
  assert.ok(await number('#m-done') > 0, '첫 화면에서 라인이 움직이지 않음');
  const kinds = await page.locator('#kinds small').allTextContents();
  assert.equal(kinds.length, 6);
  for (const [i, expected] of [/^699×521×510 mm · 갈색$/, /^510×510×521 mm · 갈색$/, /^345×264×166 mm · 갈색$/, /파랑$/, /초록$/, /빨강$/].entries()) {
    assert.match(kinds[i], expected);
  }

  // 노트로 이동했을 때 초기 빈 장면의 수치가 남지 않아야 한다.
  await page.getByRole('link', { name: '개발 노트' }).click();
  await page.waitForFunction(() => {
    const heading = document.querySelector('#notes-title').getBoundingClientRect();
    const canvas = document.querySelector('#view');
    const ratio = parseFloat(document.querySelector('#r-ratio').textContent);
    return heading.top >= 0 && heading.bottom <= innerHeight
      && Math.abs(ratio - canvas.width / canvas.clientWidth) < 0.01
      && ['#r-calls', '#r-triangles'].every(id => parseInt(document.querySelector(id).textContent, 10) > 0);
  });
  await page.getByRole('link', { name: '시뮬레이터로 돌아가기' }).click();
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#view').getBoundingClientRect();
    return canvas.top >= 0 && canvas.top < innerHeight;
  });
  console.log('✓ 개발 노트 이동과 3D 렌더링 지표');
  await page.click('[data-rate="8"]');
  await finish(12);
  assert.ok(parseFloat(await page.textContent('#m-rate')) < 5, '기본 조건의 오분류가 많음');
  console.log(`✓ SimReady 크기·색 측정과 기본 분류: ${kinds.join(' / ')}`);

  // 센서를 분기기 바로 앞에 두면 판단이 늦어 오분류가 생긴다.
  await slide('#sensor', 4.3);
  await page.waitForFunction(() => /판단 지연|팔 동작 지연/.test(document.querySelector('#reasons').textContent), null, { timeout: 120000 });
  await slide('#sensor', 2.8);
  console.log('✓ 센서 위치에 따른 분기 실패');

  // 분기 조건을 모두 지우면 기본 레인으로만 가므로 조건 오류로 집계된다.
  await tab('분기 조건');
  while (await page.locator('#rules li').count()) await page.locator('#rules li button').first().click();
  await page.click('#restart');
  await page.waitForFunction(() => /분기 조건/.test(document.querySelector('#reasons').textContent), null, { timeout: 120000 });
  await page.click('#add-rule');
  assert.equal(await page.locator('#rules li').count(), 1);
  console.log('✓ 분기 조건 편집이 분류 결과에 반영');

  // 작업이 느리면 대기열이 차고 본선이 멈춘다.
  await page.click('#defaults');
  await tab('운영');
  await slide('#service', 12);
  await slide('#rate', 70);
  await page.waitForSelector('#bottleneck[data-level=bad]', { timeout: 120000 });
  assert.match(await page.textContent('#bottleneck'), /본선이 .+ 멈춤/);
  assert.ok(await number('#m-backlog') > 0);
  console.log(`✓ 병목 표시: ${await page.textContent('#bottleneck')}`);

  // 시작 직후에는 자동 화질 조절로 해상도가 바뀐다. 병목 장면을 멈추고 센서 불빛이 가라앉은 뒤 비교한다.
  await page.click('#play');
  await page.waitForTimeout(2500);
  await compareRenderers(page, '.viewport');
  await page.click('#play');

  // 설계를 바꾸면 Sculta 형상과 그 부피에서 나온 팔 성능이 함께 바뀐다.
  await page.click('#defaults');
  await tab('설계');
  const before = await page.textContent('#arm');
  await slide('#armThickness', 0.08);
  await page.waitForFunction(old => document.querySelector('#arm').textContent.split('팔 동작')[0] !== old.split('팔 동작')[0], before);
  assert.match(await page.textContent('#part-info'), /빈틈없음/);
  assert.match(await page.textContent('#part-code'), /extrude2d/);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-format=step]')]);
  assert.equal(download.suggestedFilename(), 'arm.step');
  assert.match(readFileSync(await download.path(), 'utf8'), /^ISO-10303-21;/);
  await page.click('#drawing');
  await page.waitForFunction(() => document.querySelector('#blueprint img').naturalWidth > 0);
  await page.locator('#blueprint button').click();
  await slide('#beltWidth', 0.54);
  await page.waitForFunction(() => /폭 초과 반려/.test(document.querySelector('#bottleneck').textContent), null, { timeout: 120000 });
  console.log('✓ Sculta 재설계·STEP 내보내기·도면·폭 초과 반려');

  // C#: 적용 전에는 실행하지 않고, 적용하면 실제로 분류가 바뀐다.
  await page.click('#defaults');
  await tab('C# 제어');
  await page.fill('#source', controller('return 4;'));
  assert.match(await page.textContent('#driver'), /분기 조건/);
  await page.click('#run-code');
  await state('ok');
  assert.match(await page.textContent('#driver'), /내 C#/);
  await page.click('#restart');
  await finish(3);
  assert.match(await page.textContent('#reasons'), /분기 조건/);
  assert.ok(await number('#m-missed') > 0);
  console.log('✓ Roslyn으로 컴파일한 코드가 분류를 바꿈');

  // 진단이 나오면 이전 코드가 계속 제어하고, 고치면 다시 적용된다.
  await apply(controller('return itm.Length > 430 ? 1 : 2;'));
  await state('error');
  assert.match(await page.textContent('#diagnostics'), /3행 \d+열 · 오류 CS0103/);
  await finish(1);
  await apply(controller('Console.WriteLine($"판독 {item.Id}"); return item.Color switch { ParcelColor.Blue or ParcelColor.Green => 3, ParcelColor.Red => 4, _ => item.Length > 430 ? 1 : 2 };'));
  await state('ok');
  await page.click('#restart');
  await finish(8);
  assert.equal(await number('#m-missed'), 0, '올바른 코드인데 오분류');
  assert.match(await page.textContent('#output'), /판독 \d+/);
  await page.click('#trial');
  await page.waitForFunction(() => /같은 물품 순서/.test(document.querySelector('#trial-state').textContent), null, { timeout: 180000 });
  assert.match(await page.textContent('#trial-code'), /[1-9][\d.]*\/분/);
  console.log(`✓ 진단·수정·출력·가상 시험: ${(await page.textContent('#trial-code')).trim()}`);

  // 예외, 무한 반복, 직접 중지 뒤에도 다시 실행할 수 있다.
  await apply(controller('throw new InvalidOperationException("실험");'));
  await page.waitForSelector('#halt:not([hidden])', { timeout: 120000 });
  assert.match(await page.textContent('#halt'), /InvalidOperationException: 실험/);
  await apply(controller('while (true) { }'));
  await page.waitForFunction(() => /5초 안에/.test(document.querySelector('#halt').textContent), null, { timeout: 120000 });
  await apply(controller('return 2;'));
  await state('ok');
  await finish(1);
  await page.click('#stop-code');
  await page.waitForFunction(() => /직접 중지/.test(document.querySelector('#halt').textContent));
  await page.click('#to-rules');
  await finish(1);
  assert.match(await page.textContent('#driver'), /분기 조건/);
  console.log('✓ 예외·무한 반복 시간 초과·직접 중지 후 재시작');
});
