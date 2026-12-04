/**
 * Plugin manager, browser half: the **Plugins** entry of the sidebar and the
 * management page it opens in the main column. The page installs, enables,
 * disables, and removes the bundles of the Host's profile through the
 * `pluginManager` Remote and switches their rows in the profile's user layer.
 * A plugin that carries its own configuration renders it on this page through
 * the slots the page declares (`slot-contract.ts`).
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the root `main` keyed slot the page registers into, declared by
// ui-layout with the panel id brand, and the `sidebar.panellist` list the
// entry registers into, declared by ui-sidebar.
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: the ctx.remote Context merge and the forwarded-event key face.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: the forwarded events' own declaration (`$on`'s key face resolves
// through the owning package's client-safe types subpath).
import type {} from '@deepseek-ai/dsh-plugin-manager/types'
import { PluginManagerPage } from './PluginManagerPage.tsx'
import { PluginRefreshToast, type PluginRefreshToastFace } from './PluginRefreshToast.tsx'
import { PluginsPanelIcon } from './PluginsPanelIcon.tsx'
import { configLedgerSource } from './config-ledger.ts'
import { PluginManagerController } from './manager-store.ts'
import { en, zh, type PluginManagerLocaleKey } from './locales.ts'
import { createNavigationStore } from './navigation-store.ts'
import type {} from './slot-contract.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Cross-plugin navigation to the Plugins panel. */
    pluginNavigation: {
      /**
       * Open a bundle's details without changing the current Session.
       * An absent bundle displays the plugin list after loading.
       * @param packageName - npm package name of the bundle.
       */
      openBundle(packageName: string): void
    }
  }
}

export type { PluginManagerPageProps } from './PluginManagerPage.tsx'
export type { ConfigLedger, OfficialItem } from './config-ledger.ts'
export type { PluginManagerFace } from './manager-store.ts'
export type { PluginManagerLocaleKey } from './locales.ts'
export type {
  ConfigPageForm, PluginActivationOwnerProps, PluginAddActionsProps,
  PluginConfigViewProps, PluginDetailProps, PluginPackageRef, PluginRowRef, PluginsSubject,
} from './slot-contract.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Plugin manager tab copy. */
    'pluginManager': PluginManagerLocaleKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'pluginManager'

/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'plugins' as MainPanelId

/** Services required by the sidebar registration and the Remote methods; the inventory says whether the Host manages a profile. */
export const inject = ['slots', 'locale', 'remote', 'remote.pluginManager', 'remote.pluginInventory', 'remote.pluginRegistryProbe', 'configForms', 'layout']

/**
 * Contribute the Plugins entry to the sidebar with the management page it
 * opens, and keep it current on the Host's change events.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-plugin-manager: dictionaries')
  const t = ctx.locale.bind(NS)
  const controller = new PluginManagerController(ctx)
  ctx.effect(() => () => { controller.dispose() }, 'ui-plugin-manager: controller')
  // The Host says when what is installed, enabled, or composed changed — from
  // this page, the CLI, or another browser — and streams install output.
  ctx.effect(() => {
    // A page never rendered holds no snapshot to refresh.
    const refresh = (): void => {
      if (controller.getSnapshot().status !== 'idle') void controller.load()
    }
    const disposers = [
      ctx.remote.$on('plugin-manager/changed', refresh),
      ctx.remote.$on('plugin-manager/install-log', (chunk) => { controller.appendLog(chunk) }),
      ctx.remote.$on('plugin-manager/install-state', (progress) => { controller.installProgress(progress) }),
      ctx.on('connection/reset', refresh),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'ui-plugin-manager: host invalidations')

  // The page is a global panel: it belongs to the profile, not to a Session,
  // and the sidebar's entry selects it. What is installed and switched on is
  // the page's own; a plugin's configuration arrives through the slots the
  // page declares here, so the page never names a configurable plugin.
  const configLedger = configLedgerSource(ctx)
  const face = controller.inject(configLedger, text => ctx.locale.resolveText(text))
  // HeightLab（2026-10-17）：dsh-market 的 render 接口（ctx.provide('market')），
  // 用于插件·技能页的「市场」标签内嵌。无市场插件时 marketRender 为空，
  // 标签显示说明文案。
  type MarketControl = {
    render?: (props?: Record<string, unknown>) => React.ReactNode
    setSettingsVisible?: (visible: boolean) => void
  }
  const marketControl = (): MarketControl | undefined => {
    try {
      return (ctx as unknown as { get?: (name: string) => unknown }).get?.('market') as MarketControl | undefined
    } catch {
      return undefined
    }
  }
  // HeightLab（2026-10-17 用户拍板）：市场已并入插件·技能页的「市场」标签，
  // 设置菜单里的独立「插件市场」入口隐藏（市场自带 sectionGate 开关）。
  // 需要恢复设置入口时删除下面这行 setSettingsVisible(false)。
  const hideMarketSettingsEntry = (): void => {
    try {
      marketControl()?.setSettingsVisible?.(false)
    } catch { /* 无市场插件时忽略 */ }
  }
  hideMarketSettingsEntry()
  const marketRenderInjected = (): { marketRender?: (props?: Record<string, unknown>) => React.ReactNode } => {
    const market = marketControl()
    if (market?.render === undefined) return {}
    // 每次渲染重申隐藏（市场的 sectionGate 可能在 HMR/重启后复原）。
    hideMarketSettingsEntry()
    const render = market.render.bind(market)
    return { marketRender: (props?: Record<string, unknown>) => render(props) }
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'plugin-manager.refresh-toast', locale: NS,
    inject: (): PluginRefreshToastFace => ({
      hooks: { pluginManager: face.hooks.pluginManager },
      dismissNotice: face.dismissNotice,
    }),
  }, PluginRefreshToast))
  ctx.slots.inject('main', function* () {
    const handle = createNavigationStore(), instance = handle.create()
    const store: typeof handle = { ...handle, create: () => instance }
    yield ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      store,
      inject: () => ({ ...face, ...marketRenderInjected() }),
      children: {
        'plugins.add.actions': { kind: 'list', scope: 'root' },
        'plugins.item': { kind: 'list', scope: 'root' },
        'plugins.bundle.activation': { kind: 'keyed', scope: 'root' },
        'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
        'plugins.row.config': { kind: 'keyed', scope: 'root' },
        'plugins.detail.actions': { kind: 'list', scope: 'root' },
        'plugins.detail.badge': { kind: 'list', scope: 'root' },
        'plugins.detail.section': { kind: 'list', scope: 'root' },
        // HeightLab：技能中心整页（插件·技能合并页的「技能」标签）。
        'plugins.page.skills': { kind: 'single', scope: 'root' },
        // O286：灵感货架（「灵感与技能」页的「灵感」标签，ui-conversation 提供）。
        'plugins.page.inspiration': { kind: 'single', scope: 'root' },
        // HeightLab O44：Agent 管理整卡（合并页的「智能体」标签；owner 契约
        // 在 slot-contract.ts / ui-conversation contract）。
        'plugins.page.agents': { kind: 'list', scope: 'root' },
        // HeightLab O44：MCP 服务清单嵌入合并页「连接」页签（list 类 slot，
        // 注册方 ui-settings-plugin-inventory id='mcp'）。
        'settings.plugins.tab': { kind: 'list', scope: 'root' },

      },
    }, PluginManagerPage)
    yield ctx.layout.panelInfo.subscribe(() => {
      if (ctx.layout.panelInfo.getSnapshot().activePanelId !== PANEL_ID) instance.actions.setView({ kind: 'list' })
    })
    const disposeNavigation = ctx.reflect.provide('pluginNavigation', {
      openBundle: (packageName: string) => {
        ctx.layout.selectPanel(PANEL_ID)
        instance.actions.setView({ kind: 'package', name: packageName })
      },
    })
    yield () => { void disposeNavigation() }
  })
  /* O44（2026-11-09 用户拍板「插件管理挪到设置」）：设置页「插件管理」入口卡。
   * 同日用户复核拍板「继续隐藏——它是空的」（面向使用者的插件生态未开放，
   * 入口卡点了也是空面板）：不再注入 settings.section，入口从设置弹窗消失。
   * 面板本体保留（下方 sidebar.panellist 注册不动），专家与技能页签仍可达；
   * 恢复 = 解开本注释。 */
  // ctx.slots.inject('settings.section', () => ctx.slots.register({
  //   name: 'settings.section',
  //   id: 'plugin-management-entry',
  //   order: 22,
  //   label: () => '插件管理',
  //   inject: () => ({ close: () => {} }),
  // }, PluginManagementEntry))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 0,
    label: () => t('panel'),
    locale: NS,
  }, PluginsPanelIcon))

}
