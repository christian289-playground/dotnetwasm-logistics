// 사용자 C#을 실행하는 작업자를 관리한다. 응답이 늦으면 작업자를 버리고 새로 만든다.
const workerUrl = import.meta.resolve('./worker.js');
const runtimeUrl = import.meta.resolve('./_framework/dotnet.js');

export class Stopped extends Error {}

export class ControllerHost {
  #worker;
  #booted;
  #waiting = new Map();
  #nextId = 0;

  /** 컴파일러를 준비한다. 이미 준비 중이거나 끝났으면 같은 약속을 돌려준다. */
  prepare() {
    if (this.#booted) return this.#booted;
    const worker = this.#worker = new Worker(workerUrl, { type: 'module' });
    worker.onmessage = ({ data }) => {
      const call = this.#waiting.get(data.id);
      if (!call) return;
      this.#waiting.delete(data.id);
      clearTimeout(call.timer);
      if (data.failure) call.reject(new Error(data.failure));
      else call.resolve(data.result);
    };
    worker.onerror = event => {
      event.preventDefault();
      this.stop(event.message || '작업자를 실행할 수 없습니다.');
    };
    return this.#booted = this.#send({ type: 'boot', runtimeUrl }, 90_000);
  }

  async call(message, limit) {
    await this.prepare();
    return this.#send(message, limit);
  }

  /** 실행 중인 코드를 즉시 끊는다. 작업자 종료가 무한 반복을 멈추는 유일한 방법이다. */
  stop(reason) {
    this.#worker?.terminate();
    this.#worker = this.#booted = undefined;
    for (const { reject, timer } of this.#waiting.values()) {
      clearTimeout(timer);
      reject(new Stopped(reason));
    }
    this.#waiting.clear();
  }

  #send(message, limit) {
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop(`${limit / 1000}초 안에 응답하지 않아 중지했습니다.`), limit);
      this.#waiting.set(id, { resolve, reject, timer });
      this.#worker.postMessage({ ...message, id });
    });
  }
}
