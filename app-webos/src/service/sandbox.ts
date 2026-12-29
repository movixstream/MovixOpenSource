import { QuickJSContext, QuickJSRuntime, QuickJSWASMModule, newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-asmjs-mjs-release-sync';
import { errorMessage, log } from './util';

/**
 * QuickJS en asm.js : le Node 8 de webOS 5 ne lit pas le WebAssembly d'un
 * compilateur récent. Sert à exécuter le code des pages Fsvid / Vidzy, qui
 * ne doit jamais toucher au processus de la télé.
 */
let engine: QuickJSWASMModule | null = null;
let loading: Promise<void> | null = null;

export function loadSandbox(): Promise<void> {
  if (!loading) {
    loading = newQuickJSWASMModuleFromVariant(variant as any).then(
      (m) => {
        engine = m;
      },
      (e) => {
        loading = null;
        log('warn', 'sandbox', `QuickJS indisponible : ${errorMessage(e)}`);
      },
    );
  }
  return loading;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export class Sandbox {
  private runtime: QuickJSRuntime | null = null;
  private context: QuickJSContext | null = null;

  constructor(memory: number, stack: number) {
    if (!engine) return;
    this.runtime = engine.newRuntime();
    this.runtime.setMemoryLimit(clamp(Number(memory) || 32 << 20, 4 << 20, 64 << 20));
    this.runtime.setMaxStackSize(clamp(Number(stack) || 512 << 10, 256 << 10, 2 << 20));
    this.context = this.runtime.newContext();
  }

  evaluate(code: string, filename: string, timeoutMs: number): { ok: boolean; value?: string | null; error?: string } {
    if (!this.runtime || !this.context) return { ok: false, error: 'quickjs_unavailable' };
    this.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs));
    const result = this.context.evalCode(code, filename);
    if (result.error) {
      const e: any = this.context.dump(result.error);
      result.error.dispose();
      return { ok: false, error: String((e && e.message) || e) };
    }
    const value = this.context.dump(result.value);
    result.value.dispose();
    return { ok: true, value: value === undefined || value === null ? null : typeof value === 'object' ? JSON.stringify(value) : String(value) };
  }

  dispose(): void {
    try {
      if (this.context) this.context.dispose();
      if (this.runtime) this.runtime.dispose();
    } catch (e) {
      log('debug', 'sandbox', errorMessage(e));
    }
    this.context = null;
    this.runtime = null;
  }
}
