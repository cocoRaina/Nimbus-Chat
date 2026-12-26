import ChatThemeSettings from './settings/ChatThemeSettings'
import WakeSettings from './settings/WakeSettings'
import ServiceSettings from './settings/ServiceSettings'
import WeatherSettings from './settings/WeatherSettings'
import VoiceSettings from './settings/VoiceSettings'
import HomePage from './HomePage'
import ExportPage from './ExportPage'
import ServiceMaintenancePage from './ServiceMaintenancePage'
import { Link, Navigate } from 'react-router-dom'
import ConfirmDialog from '../components/ConfirmDialog'
import LocalAvatar from '../components/LocalAvatar'
import { useSettingsForm, type SettingsPageProps } from './settings/useSettingsForm'
import { ModelSettings } from './settings/ModelSettings'
import { GenerationSettings } from './settings/GenerationSettings'
import { CompressionSettings } from './settings/CompressionSettings'
import { MemorySettings } from './settings/MemorySettings'
import { PersonaSettings } from './settings/PersonaSettings'
import './SettingsPage.css'

const SettingsPage = (props: SettingsPageProps) => {
  const { user, settings, ready } = props
  const form = useSettingsForm(props)
  const {
    group,
    category,
    sectionClass,
    pageTitle,
    sections,
    advancedSections,
    titles,
    goBack,
    requestNavigation,
    pendingDisable,
    setPendingDisable,
    handleDisableModel,
    showUnsavedPromptDialog,
    handleStayOnPage,
    handleLeaveWithoutSave,
    handleSaveAndLeave,
  } = form
  if (group && !category) return <Navigate to="/settings" replace />

  const shellClass = category ? 'settings-shell app-shell settings-group' : 'settings-shell app-shell'
  const header = (
    <header className="settings-header app-shell__header">
      <button
        type="button"
        className="page-back-btn"
        aria-label="返回"
        onClick={() => requestNavigation(goBack)}
      >
        ‹
      </button>
      <h1 className="ui-title">{pageTitle}</h1>
      <span className="header-spacer" />
    </header>
  )

  if (!ready || !settings)
    return (
      <div className={shellClass}>
        {header}
        <div className="settings-page app-shell__content">
          <div className="settings-loading" role="status">
            正在加载设置...
          </div>
        </div>
      </div>
    )

  return (
    <div className={shellClass}>
      {header}
      <div className="settings-page app-shell__content">
        {group === 'appearance' && (
          <>
            <ChatThemeSettings key={user?.id ?? 'local'} userId={user?.id ?? 'local'} />
            <HomePage user={user} mode="appearance" />
          </>
        )}
        {group === 'account' && (
          <section className={sectionClass}>
            <ExportPage user={user} embedded />
          </section>
        )}
        {sections.includes('advanced') ? (
          <nav className="settings-link-list settings-category-cards" aria-label="高级设置分类">
            {advancedSections.map((key) => (
              <Link className="settings-link-card" key={key} to={`/settings/preferences?section=${key}`}>
                {titles[key]}{' '}
                <span className="settings-card-chevron" aria-hidden="true">
                  ›
                </span>
              </Link>
            ))}
          </nav>
        ) : null}
        {sections.includes('appearance') ? (
          <section id="preferences-appearance" className={sectionClass}>
            <div className="settings-form">
              <div className="settings-avatar-section">
                <div className="settings-avatar-item">
                  <LocalAvatar storageKey="syzygy-homepage-avatar" alt="沈暮的头像" />
                </div>
              </div>
            </div>
          </section>
        ) : null}
        {sections.includes('models') ? <ModelSettings {...form.model} /> : null}
        {sections.includes('voice') && <VoiceSettings className={sectionClass} />}
        {sections.includes('weather') && (
          <WeatherSettings className={sectionClass} title={category ? titles.weather : undefined} />
        )}
        {sections.includes('generation') ? <GenerationSettings {...form.generation} /> : null}
        {sections.includes('compression') ? <CompressionSettings {...form.compression} /> : null}
        {sections.includes('memory') ? <MemorySettings {...form.memory} /> : null}
        {sections.includes('wake') && (
          <WakeSettings
            className={sectionClass}
            title={category ? titles.wake : undefined}
            modelIds={form.model.draftEnabledModels}
          />
        )}
        {sections.includes('persona') ? <PersonaSettings {...form.persona} /> : null}
        {sections.includes('vps') && (
          <ServiceSettings className={sectionClass} title={category ? titles.vps : undefined} />
        )}

        {group === 'services' && (
          <div className="settings-service-tools">
            <ServiceMaintenancePage embedded />
            <nav className="settings-link-list" aria-label="诊断工具">
              <Link className="settings-link-card" to="/usage">
                <span className="settings-card-copy">
                  <strong>用量与诊断</strong>
                  <small>查看 Token、缓存命中和费用</small>
                </span>
                <span className="settings-card-chevron" aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link className="settings-link-card" to="/console">
                <span className="settings-card-copy">
                  <strong>Console</strong>
                  <small>查看操作记录</small>
                </span>
                <span className="settings-card-chevron" aria-hidden="true">
                  ›
                </span>
              </Link>
            </nav>
          </div>
        )}

        <p
          style={{
            textAlign: 'center',
            opacity: 0.5,
            fontSize: 12,
            margin: '24px 0 8px',
            userSelect: 'text',
          }}
        >
          构建 {__BUILD_ID__}
        </p>
      </div>

      <ConfirmDialog
        open={pendingDisable !== null}
        title="停用这个模型？"
        description="停用后模型会从猫咪模型库移除，并不会删除云端数据。"
        confirmLabel="停用"
        onCancel={() => setPendingDisable(null)}
        onConfirm={handleDisableModel}
      />

      <ConfirmDialog
        open={showUnsavedPromptDialog}
        title="有未保存的系统提示词"
        description="离开当前页面前是否保存修改？"
        confirmLabel="保存并离开"
        cancelLabel="取消"
        neutralLabel="不保存离开"
        onCancel={handleStayOnPage}
        onNeutral={handleLeaveWithoutSave}
        onConfirm={handleSaveAndLeave}
      />
    </div>
  )
}

export default SettingsPage
