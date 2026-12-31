# 물류센터 자동화 시뮬레이터 · 작업 규칙

- 공개 저장소: christian289-playground/dotnetwasm-logistics. GitHub CLI와 원격 git 작업 전에 환경 변수 GH_TOKEN/GITHUB_TOKEN을 해제하고 gh api user --jq .login으로 christian289 확인, 다르면 gh auth switch -u christian289. 한국어로 결과를 보고한다.
- 커밋은 관례형 접두사와 한글 요약으로 쓴다. 요청한 배포 범위에서 검증 후 master로 한 번만 푸시한다. 강제 푸시, 검사 우회, 브랜치 보호 완화 금지.

## 사용 기술과 역할

- .NET 11(net11.0) WebAssembly로 C# 계산을 실행한다. Blazor 없이 Microsoft.NET.Sdk.WebAssembly와 JSExport로 연결한다. Sculta WASM이 설비 형상을 만들고 NVIDIA SimReady GLB가 물품과 팔레트 모형을 제공한다.
- 3D 화면은 기본 Three.js와 선택형 Silk.NET 중 하나가 WebGL 2로 그린다. GLB 읽기, 시점 조작, 센서 선택과 끌기, GLSL 셰이더 생성은 항상 Three.js가 맡는다. `silk/bridge.js`가 장면과 완성된 셰이더를 넘기면 C#이 Silk.NET.OpenGLES로 버퍼·텍스처, 컬링·정렬, 그림자 맵, 유니폼과 그리기 호출을 처리한다.
- `silk/switch.js`는 Silk.NET을 처음 선택할 때만 `./silk/_framework`의 별도 .NET 런타임을 불러온다. 로딩·렌더링 실패 시 안내와 함께 Three.js로 복귀한다. 물류 계산 및 Roslyn 작업자와 렌더러 런타임을 섞지 않는다.
- 독립 앱이며 목록은 https://christian289-playground.github.io/dotnetwasm-toy/ 이다. 이 저장소만 빌드·배포한다.
- 사용자 제어 코드는 Roslyn(Microsoft.CodeAnalysis.CSharp)이 전용 Web Worker 안에서 컴파일하고 실행한다. 화면 쪽 런타임은 같은 배포본을 쓰되 컴파일러 어셈블리를 받지 않는다.
- 물품은 대형·정육면·소형 상자, 파란 드럼, 초록 수거함, 빨간 양동이이고 적재대는 블록 팔레트다. 크기와 대표 색은 불러온 GLB의 삼각형과 텍스처를 C#의 Catalog가 재서 정한다.

## 구현 방식

- `src/`는 물류 계산, `silk/`는 별도 렌더러 프로젝트와 연결 모듈, `web/`는 esbuild 브라우저 모듈, `src/wwwroot/`는 정적 화면·모형이다. 네이티브 빌드에 필요한 `dotnet workload install wasm-tools --skip-manifest-update`를 먼저 실행한다. `npm ci --ignore-scripts` → `npm run build` → `npm test` 후 필요시 `npm start`로 `/dotnetwasm-logistics/`를 확인한다. GitHub Actions는 검사된 `artifacts/site/`를 Jekyll 없이 게시한다. `_framework`와 `silk/_framework` 모두 유지한다.
- `silk/`와 `scripts/renderers.mjs`는 8개 앱의 공통 파일이다. `web/scene.js`에서 `WebGLRenderer` 생성 직후 `createSwitch`를 호출해야 생성되는 셰이더를 빠짐없이 받는다. 그리기와 통계는 각각 `output.render`와 `output.info`를 쓴다. `npm test`는 `#play`로 일시 정지하고 약 2.5초 뒤 `.viewport`의 픽셀을 비교한 다음 Three.js로 돌아와 재생한다.
- `bridge.js`의 `VIEW`·`ITEM`·`LIGHT`·`MATERIAL` 크기와 필드 순서를 `Frame.cs`와 일치시킨다. 좌표는 배정밀도로 계산해 GPU에 넘길 때 한 번만 반올림한다. 새로운 GL 함수 포인터 형식은 `silk/Signatures.cs`에도 선언해야 브라우저에서 호출할 수 있다.
- 자산과 WASM은 상대 경로, 대량 자료는 픽셀별 호출 대신 버퍼로 일괄 전달한다. SimReady 원저작자 NVIDIA, codepawl 변환 출처, CC BY 4.0 링크 및 변경 내역을 유지한다.
- src/Simulation.cs가 투입·본선·분기 팔·레인·적재를 시간 단계로 계산하고, src/Design.cs가 설계 값을 Sculta 코드와 팔 관성·휨으로 바꾼다. src/ControlApi.cs는 사용자 코드에 공개하는 형식, src/Bridge.cs는 화면, src/Runner.cs는 작업자의 진입점이다.
- 판단은 물품마다 한 번이다. 실시간 라인은 작업자의 응답이 올 때까지 가상 시간을 멈추고, 가상 시험은 작업자 안에서 같은 Simulation을 한꺼번에 돌린다. 5초를 넘긴 판단과 중지는 작업자를 종료해 처리하고, 라인은 사용자가 다시 적용하거나 분기 조건으로 돌릴 때까지 세운다.
- 사용자 코드는 적용 단추를 누르기 전에 실행하지 않고 저장하거나 전송하지 않는다. 탭을 열 때는 컴파일러만 준비한다. 트리밍을 끄지 않으면 사용자 코드가 부를 기본 라이브러리가 사라진다.
- worker.js는 dotnet.js를 불러오기 전에 onmessage를 할당하지 않고 addEventListener를 쓴다. 미리 할당하면 런타임이 pthread로 오인한다.

## 기술적 한계

- GitHub Pages는 정적 호스팅이다. 서버, 교차 출처 격리 헤더, 공유 메모리에 의존하지 않는다. .NET은 단일 스레드로 실행하고 별도 Worker는 메시지로 통신한다. 사용자 자료는 브라우저 안에서만 처리한다.
- WebGL 2 지원 브라우저가 필요하다. 변환된 모형과 단순화된 시뮬레이션은 실제 물체의 정밀 측정·판정을 대신하지 않는다.
- Silk.NET은 점, 스키닝, 모프, 와이어프레임, 배경 텍스처, 점광원 그림자를 지원하지 않는다. Three.js의 `renderer.properties`와 `shadow` 내부 구조를 사용하므로 버전을 올릴 때는 픽셀 비교부터 확인한다.
- 물품은 앞뒤 간격만 지키는 1차원 흐름으로 움직인다. 마찰, 충돌, 넘어짐은 계산하지 않는다. 위치 추적 오차, 신호 지연, 재질 밀도와 강성은 고정한 가정값이다.
- 컴파일러와 기본 라이브러리를 모두 포함하므로 처음 받을 자료가 크다. 진단 문구는 Roslyn의 영어 원문이다.
