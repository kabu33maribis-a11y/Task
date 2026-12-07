// 設定画面の「AI」セクション。プロバイダ選択・API キー・モデル・接続テスト。
import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { testAiConnection } from '../lib/ai/index.js'
import { runAppCommand } from '../lib/appCommands.js'
import { PROVIDERS } from '../lib/ai/providers/index.js'
import { setProviderField, updateAiSettings, useAiSettings } from '../lib/ai/settings.js'
import { Segmented, SettingRow, SettingSection } from './settingsShared.jsx'

const PROVIDER_OPTIONS = Object.values(PROVIDERS).map((p) => ({ id: p.id, label: p.label }))

export default function AiSettingsSection() {
  const settings = useAiSettings()
  const provider = PROVIDERS[settings.providerId]
  const [showKey, setShowKey] = useState(false)
  const [test, setTest] = useState({ state: 'idle', message: '' })

  async function runTest() {
    setTest({ state: 'running', message: '確認中…' })
    try {
      const { label, model } = await testAiConnection()
      setTest({ state: 'ok', message: `${label}（${model}）に接続できました` })
    } catch (e) {
      setTest({ state: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <SettingSection
      title="AI"
      description="入力欄の AI ボタンで、文章から日付・優先度・サブタスクを読み取ります。"
    >
      <SettingRow label="使う AI">
        <Segmented
          ariaLabel="使う AI"
          value={settings.providerId}
          onChange={(id) => {
            updateAiSettings({ providerId: id })
            setTest({ state: 'idle', message: '' })
          }}
          options={PROVIDER_OPTIONS}
        />
      </SettingRow>

      <SettingRow
        label={`${provider.label} の API キー`}
        hint={`この端末内にだけ保存します。発行: ${provider.keyUrl}`}
        stacked
      >
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="btn"
            style={{ flex: 1, minWidth: 0 }}
            type={showKey ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            value={settings.keys[provider.id] ?? ''}
            placeholder="API キーを貼り付け"
            onChange={(e) => setProviderField('keys', provider.id, e.target.value.trim())}
          />
          <button
            className="btn btn-sm"
            type="button"
            onClick={() => setShowKey((v) => !v)}
            aria-label={showKey ? 'キーを隠す' : 'キーを表示'}
            title={showKey ? 'キーを隠す' : 'キーを表示'}
          >
            {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
      </SettingRow>

      <SettingRow label="モデル" hint="空欄なら既定のモデルを使います。" stacked>
        <input
          className="btn"
          type="text"
          spellCheck={false}
          value={settings.models[provider.id] ?? ''}
          placeholder={provider.defaultModel}
          onChange={(e) => setProviderField('models', provider.id, e.target.value.trim())}
        />
      </SettingRow>

      <SettingRow label="接続テスト" hint={test.message || undefined}>
        <button
          className="btn btn-sm"
          type="button"
          onClick={runTest}
          disabled={test.state === 'running'}
        >
          {test.state === 'running' ? '確認中…' : 'テスト'}
        </button>
      </SettingRow>

      <SettingRow label="AI ラボ" hint="送ったリクエスト・返ったレスポンスと、各変数の中身を段階ごとに見られます。">
        <button className="btn btn-sm" type="button" onClick={() => runAppCommand('nav', { id: 'ailab' })}>
          開く
        </button>
      </SettingRow>
    </SettingSection>
  )
}
