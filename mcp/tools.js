// MCP サーバー用: DB から snapshot を読み、共用の問い合わせロジックに渡す。
import { loadSnapshot } from './db.js'
import * as q from '../src/lib/taskQuery.js'

export const getOverview = () => q.getOverview(loadSnapshot())
export const searchTasks = (args) => q.searchTasks(loadSnapshot(), args)
export const getTask = (args) => q.getTask(loadSnapshot(), args)
export const getAgenda = (args) => q.getAgenda(loadSnapshot(), args)
export const getWbs = (args) => q.getWbs(loadSnapshot(), args)
export const getStats = (args) => q.getStats(loadSnapshot(), args)
