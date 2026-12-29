// .NET 런타임과 Roslyn, 사용자 제어 코드를 화면과 분리된 작업자에서 돌린다.
// 무한 반복은 이 작업자를 통째로 종료해서 멈추고, 화면이 새 작업자를 만든다.
let runner;

async function boot(runtimeUrl) {
  const { dotnet } = await import(runtimeUrl);
  const { getAssemblyExports, getConfig } = await dotnet.create();
  runner = (await getAssemblyExports(getConfig().mainAssemblyName)).Logistics.Runner;
  runner.Initialize();
}

const handlers = {
  boot: ({ runtimeUrl }) => boot(runtimeUrl),
  compile: ({ source }) => JSON.parse(runner.Compile(source)),
  start: () => JSON.parse(runner.Start()),
  decide: ({ request }) => JSON.parse(runner.Decide(request)),
  trial: ({ config, seconds, user }) => JSON.parse(runner.Trial(config, seconds, user)),
};

// onmessage를 import 전에 할당하면 런타임이 이 작업자를 pthread로 오인하므로 addEventListener를 쓴다.
self.addEventListener('message', async ({ data }) => {
  try {
    self.postMessage({ id: data.id, result: await handlers[data.type](data) });
  } catch (error) {
    self.postMessage({ id: data.id, failure: String(error?.message ?? error) });
  }
});
