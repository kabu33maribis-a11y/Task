// AI の設定（使うプロバイダ・プロバイダごとの API キーとモデル）。
// 端末ごとの設定なので localStorage に置く。DB やバックアップには入らない。
import { useSyncExternalStore } from 'react'
import { DEFAULT_PROVIDER_ID, PROVIDERS } from './providers/index.js'

export const AI_SETTINGS_KEY = 'taskmanager.ai.settings'

/**
 * @typedef {{ providerId: string, keys: Record<string, string>, models: Record<string, string> }} AiSettings
 * keys / models はプロバイダ id ごと。models が空ならそのプロバイダの defaultModel を使う。
 */

/** @type {AiSettings} */
const EMPTY = { providerId: DEFAULT_PROVIDER_ID, keys: {}, models: {} }

const listeners = new Set()
let cache = null

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(AI_SETTINGS_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object') return EMPTY
    return {
      providerId: PROVIDERS[raw.providerId] ? raw.providerId : DEFAULT_PROVIDER_ID,
      keys: { ...raw.keys },
      models: { ...raw.models },
    }
  } catch {
    return EMPTY
  }
}

/** @returns {AiSettings} */
export function getAiSettings() {
  if (!cache) cache = read()
  return cache
}

/** @param {Partial<AiSettings>} patch */
export function updateAiSettings(patch) {
  const next = { ...getAiSettings(), ...patch }
  try {
    localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  cache = next
  listeners.forEach((l) => l())
}

/** あるプロバイダのキーまたはモデルだけ変える */
export function setProviderField(field, providerId, value) {
  const s = getAiSettings()
  updateAiSettings({ [field]: { ...s[field], [providerId]: value } })
}

function subscribe(cb) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useAiSettings() {
  return useSyncExternalStore(subscribe, getAiSettings, () => EMPTY)
}
