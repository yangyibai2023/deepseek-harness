/**
 * Web boot kernel. It owns only the module system, Cordis loader, and a
 * React gate (HeightLab capsule + login) rendered from first paint. The
 * dynamic UI renderer receives the mount point after every client entry
 * activates AND the login gate approves it.
 * @module @deepseek-ai/dsh-client-web/src/boot
 */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type {
  BootManifest, ClientModuleCreateOptions, ClientModuleSystem, DshWindow,
} from '@deepseek-ai/dsh-client-modules/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { AppRoot } from './AppRoot.tsx'
import { getStaticModules } from './seed.ts'
import { createLoaderStatusStore, createSignal, STATE_LABELS } from './loader-status.ts'
import './base.css'
/* ── ⭐⭐⭐O132（2026-11-27 真实用户实证，2026-12-03 发布前落地）────────────
 *
 * ## 事故
 * 真实用户（Mac 0.5.11）报「connection lost 无限重试」。浏览器控制台实证：
 *   TypeError: AbortSignal.any is not a function
 *   TypeError: Promise.withResolvers is not a function
 * → 连接层/gateway client 在旧 WebView 上直接崩，重试永不成功。
 *
 * ## 根因
 * 这两个都是 **ES2024** API：
 *   · `Promise.withResolvers` —— Safari 17.4+ / macOS 14.4+
 *   · `AbortSignal.any`       —— 同为较新特性
 * 我们的 WebView 跟随系统（macOS 13/14.3 及更早都不支持），
 * 而 `ui-sidebar-documentpreview` 有 8 处、连接层有多处直接调用 →
 * **页面初始化就抛错**，用户看到的是"网络问题"，实际是运行时缺 API。
 *
 * ## 修法
 * 在**最早加载处**（boot.ts，任何业务模块之前）打 polyfill。
 * 只用 `Object.defineProperty` 在缺失时补，**不覆盖**原生实现
 * （支持的浏览器继续用原生，行为/性能零变化）。
 *
 * ⛔ 不要把这些调用改成「每个调用点自己兜底」—— 8+ 处分散兜底必然漏，
 *   而且新代码还会继续写 `AbortSignal.any`。**一处 polyfill 根治。**
 * ⛔ 不要用 core-js 之类的整包 polyfill —— 体积大且会改其他全局行为。
 *   这两个 API 的实现各十行，手写更可控。
 * 🔑 判据：`typeof AbortSignal.any === 'function'` 且
 *   `typeof Promise.withResolvers === 'function'` —— 门禁 I10ex40 钉这个。 */
{
  /* Promise.withResolvers（ES2024）—— 返回 { promise, resolve, reject } */
  const P = Promise as unknown as { withResolvers?: unknown }
  if (typeof P.withResolvers !== 'function') {
    Object.defineProperty(P, 'withResolvers', {
      configurable: true,
      writable: true,
      value: function withResolvers<T>(): {
        promise: Promise<T>
        resolve: (value: T | PromiseLike<T>) => void
        reject: (reason?: unknown) => void
      } {
        let resolve!: (value: T | PromiseLike<T>) => void
        let reject!: (reason?: unknown) => void
        const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
        return { promise, resolve, reject }
      },
    })
  }

  /* AbortSignal.any（ES2024）—— 任一 signal 中止则返回的 signal 中止 */
  const AS = AbortSignal as unknown as { any?: unknown }
  if (typeof AS.any !== 'function') {
    Object.defineProperty(AS, 'any', {
      configurable: true,
      writable: true,
      value: function any(signals: readonly AbortSignal[]): AbortSignal {
        const controller = new AbortController()
        const onAbort = (): void => { controller.abort() }
        for (const signal of signals) {
          if (signal.aborted) {
            controller.abort()
            break
          }
          signal.addEventListener('abort', onAbort, { once: true })
        }
        /* 返回的 signal 中止后解绑所有监听，避免长生命周期 signal 泄漏监听器
         * （原版实现同样会在中止时清理）。 */
        controller.signal.addEventListener('abort', () => {
          for (const signal of signals) signal.removeEventListener('abort', onAbort)
        }, { once: true })
        return controller.signal
      },
    })
  }
}

/** Module transport hook replaced by jsdom tests. */
export type BootSeams = Pick<ClientModuleCreateOptions, 'loadBundle'>

/** Browser boot entry consumed by `apps/web`. */
export class AppWebEntry {
  private readonly container: HTMLElement
  private readonly seams: BootSeams | undefined
  private readonly status = createLoaderStatusStore()
  private readonly settled = createSignal(false)
  private readonly error = createSignal<string | undefined>(undefined)
  private ctx: Context | undefined
  private modules!: ClientModuleSystem
  private manifest!: BootManifest
  private root: Root | undefined
  private mountRealUI: (() => void) | undefined

  /**
   * Draw the HeightLab gate (capsule + login); {@link run} starts the loader.
   * @param container - Application mount point.
   * @param seams - Optional module transport replacement.
   */
  constructor(container: HTMLElement, seams?: BootSeams) {
    this.container = container
    this.seams = seams
    this.root = createRoot(container)
    this.root.render(createElement(AppRoot, {
      settled: this.settled,
      status: this.status,
      error: this.error,
      mountRealUI: () => { this.mountRealUI?.() },
    }))
  }

  /**
   * Load and activate every client entry, then hand the mount point to the
   * UI renderer. Plugin failures remain visible on the boot gate.
   * @returns Resolves after application mount or failure rendering.
   */
  async run(onFailure?: (reason: unknown) => void): Promise<void> {
    try {
      // Boot-readiness gate: whichever bootstrap applies the injection table
      // settles this deferred once every row has taken effect — the served
      // index resolves it in the rendered tail, so the await returns on the
      // next microtask; an asynchronous bootstrap resolves it after its last
      // row, or rejects it into the failure rendering below. An absent global
      // means no bootstrap owns the document and there is nothing to wait for.
      await (globalThis as { __DSH_BOOT_READY__?: { promise: Promise<void> } }).__DSH_BOOT_READY__?.promise
      const win = globalThis as DshWindow
      const moduleLoader = win.__ModuleLoader__
      if (moduleLoader === undefined) {
        throw new Error('web boot: window.__ModuleLoader__ bootstrap facade is missing')
      }
      // A pre-injected transport (the worker preview page) owns bundle bytes;
      // its loadBundle is the default and explicit seams still win. The global
      // is `ClientTransportHooks`, owned by @deepseek-ai/dsh-client-connection;
      // this structural slice reads one optional member without adding a
      // package edge.
      const transport = (globalThis as {
        __DSH_TRANSPORT__?: { loadBundle?: ClientModuleCreateOptions['loadBundle'] }
      }).__DSH_TRANSPORT__
      this.modules = moduleLoader.create({
        boot: win.__DSH_BOOT__,
        staticModules: getStaticModules(),
        ...transport?.loadBundle === undefined ? {} : { loadBundle: transport.loadBundle },
        ...this.seams,
      })
      this.manifest = this.modules.manifest

      const prefetching = this.prefetchImmediateTier()
      const ctx = new Context()
      this.ctx = ctx
      await this.runPluginBoot(ctx, prefetching)
      await this.mountApp(ctx)
      // 只有插件树全部就绪且 uiRenderer 已登记挂载面后才放行登录门：
      // AppRoot 看到 settled 后进入登录校验，通过后调用 mountRealUI。
      this.settled.set(true)
    } catch (reason) {
      console.error(reason)
      this.error.set(reason instanceof Error ? reason.message : String(reason))
      if (onFailure !== undefined) onFailure(reason)
    }
  }

  /** Dispose the client plugin tree and the gate root. */
  async dispose(): Promise<void> {
    const ctx = this.ctx
    this.ctx = undefined
    if (ctx !== undefined) await ctx.fiber.dispose()
    this.root?.unmount()
    this.root = undefined
  }

  /**
   * Register the real-UI mount face through a dependency fiber so replacing
   * uiRenderer remounts the application; the login gate calls it on approval.
   */
  private async mountApp(ctx: Context): Promise<void> {
    await ctx.inject(['uiRenderer'], (scope) => {
      scope.effect(() => {
        this.mountRealUI = () => {
          this.root?.unmount()
          this.root = undefined
          scope.uiRenderer.mount(this.container)
        }
        return () => {
          this.root?.unmount()
          this.root = undefined
        }
      }, 'web boot: application mount')
    })
  }

  /** Prefetch stage-one bundles and their dynamic requests before concurrent plugin imports. */
  private async prefetchImmediateTier(): Promise<void> {
    await Promise.all(this.manifest.plugins
      .filter(row => row.immediately)
      .map(row => this.modules.prefetch(row.id).catch((_prefetchError: unknown) => {
        // Prefetch only starts transport early; the Loader import retries and reports this bundle failure.
      })))
  }

  /** Mount the Loader, create all graph entries, await quiescence, and audit activation. */
  private async runPluginBoot(ctx: Context, prefetching: Promise<void>): Promise<void> {
    await ctx.plugin(Loader)
    const loader = ctx.loader
    loader.internal = this.modules as never

    ctx.on('internal/status', (fiber) => {
      const entry = fiber.entry
      if (entry === undefined || entry.fiber === undefined) return
      this.status.set(entry.options.name, STATE_LABELS[entry.fiber.state])
    })

    const rows = this.manifest.plugins.map(row => row.id)
    await prefetching
    await Promise.all(rows.map(async (name) => {
      this.status.set(name, 'loading')
      const id = await loader.create({ name })
      if (loader.resolve(id).fiber === undefined) this.status.set(name, 'failed')
    }))

    await loader.await()
    this.assertEntriesActive(ctx)
  }

  /** Reject entries that failed import/apply or still wait on missing services. */
  private assertEntriesActive(ctx: Context): void {
    const failures: string[] = []
    for (const entry of ctx.loader.entries()) {
      const name = entry.options.name
      if (entry.fiber === undefined) {
        /* 2026-11-26（O96 粒子页第四层固化）：import 失败的真实原因存在
         * 模块系统的 importErrors 表里，但这个断言只报 "(see console)"——
         * WebView console 在用户机器上不可达，等于零证据。把原因直接带进
         * 断言消息（经 console.error → 宿主日志桥接落地）。 */
        const importErrors = (this.modules as unknown as { importErrors?: Map<string, unknown> }).importErrors
        const detail = importErrors?.get(name)
        const detailText = detail instanceof Error ? detail.message : detail !== undefined ? String(detail) : 'see console for the import error'
        failures.push(`${name}: import failed — ${detailText}`)
        continue
      }
      const state = STATE_LABELS[entry.fiber.state]
      if (state === 'active') continue
      if (state === 'pending') {
        const missing = Object.keys(entry.fiber.inject).filter(service => ctx.get(service) === undefined)
        failures.push(`${name}: pending (waiting for service${missing.length === 1 ? '' : 's'}: ${missing.join(', ') || 'unknown'})`)
      } else {
        failures.push(`${name}: ${state}`)
      }
    }
    if (failures.length > 0) {
      throw new Error(`web boot: ${String(failures.length)} entr${failures.length === 1 ? 'y' : 'ies'} did not activate\n${failures.join('\n')}`)
    }
  }
}
