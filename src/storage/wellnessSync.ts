import type { CheckinEntry } from '../types'
import { supabase } from '../supabase/client'
import { computePeriodMetrics } from '../hooks/useHomeWidgetData'
import { requireAuthenticatedUserId } from './requireUser'

type PeriodCycleRow = {
  start_date: string
  end_date?: string | null
  cycle_length?: number | null
  notes?: string | null
}

type CheckinRow = {
  id: string
  user_id: string
  checkin_date: string
  created_at: string
}

const mapCheckinRow = (row: CheckinRow): CheckinEntry => ({
  id: row.id,
  userId: row.user_id,
  checkinDate: row.checkin_date,
  createdAt: row.created_at,
})

export const fetchHealthSnapshot = async (): Promise<string | null> => {
  if (!supabase) return null
  const [healthResult, periodResult] = await Promise.all([
    supabase
      .from('health_data')
      .select('date,sleep_hours,deep_sleep_hours,light_sleep_hours,rem_sleep_hours,sleep_quality,steps,notes')
      .order('date', { ascending: false })
      .limit(3),
    // Up to 6 recent cycles: the newest row is the "current" one, the
    // rest feed the adaptive cycle-length median (same as the home widget).
    supabase
      .from('period_tracking')
      .select('start_date,end_date,cycle_length,notes')
      .order('start_date', { ascending: false })
      .limit(6),
  ])

  const parts: string[] = []
  type HealthRow = {
    date?: string
    sleep_hours?: number
    deep_sleep_hours?: number
    light_sleep_hours?: number
    rem_sleep_hours?: number
    sleep_quality?: string
    steps?: number
    notes?: string
  }
  // The auto health sync often creates today's row as an empty stub before
  // Health Connect has anything (sleep lands late morning, steps trickle in).
  // Taking strictly the latest row then yields nothing to inject — skip
  // empty stubs and fall back to the newest row that actually has data.
  const rows = (healthResult.data ?? []) as HealthRow[]
  const row = rows.find((r) => r.sleep_hours || r.steps || r.notes)

  if (row) {
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
    const items: string[] = []
    if (row.sleep_hours) {
      const stages: string[] = []
      if (row.deep_sleep_hours) stages.push(`深睡 ${row.deep_sleep_hours}h`)
      if (row.rem_sleep_hours) stages.push(`REM ${row.rem_sleep_hours}h`)
      if (row.light_sleep_hours) stages.push(`浅睡 ${row.light_sleep_hours}h`)
      const stageStr = stages.length > 0 ? `（${stages.join('／')}）` : row.sleep_quality ? `（${row.sleep_quality}）` : ''
      items.push(`昨晚睡了 ${row.sleep_hours}h${stageStr}`)
    }
    if (row.steps) items.push(`步数 ${row.steps}`)
    if (row.notes) items.push(row.notes)
    if (items.length) {
      // Data from an older day (today's stub was empty) — label it so the
      // model doesn't present stale numbers as last night's.
      const staleLabel = row.date && row.date !== todayStr ? `（${row.date} 记录）` : ''
      parts.push(`${staleLabel}${items.join('，')}`)
    }
  }

  // Label the period line with phase + cycle day (e.g. 黄体期，本周期第20天)
  // instead of the bare start date — computed the same way as the home
  // widget so the model and the UI never disagree.
  const periodRows = (periodResult.data ?? []) as PeriodCycleRow[]
  const current = periodRows[0]
  if (current?.start_date) {
    const metrics = computePeriodMetrics(
      {
        start_date: current.start_date,
        end_date: current.end_date ?? null,
        cycle_length: current.cycle_length ?? null,
        notes: current.notes ?? null,
      },
      periodRows,
    )
    if (metrics) {
      const { phase, cycleDay, daysToNext } = metrics
      const nextHint =
        daysToNext > 0
          ? `预计 ${daysToNext} 天后下次经期`
          : daysToNext === 0
            ? '预计今天来下次经期'
            : `下次经期已推迟 ${-daysToNext} 天`
      parts.push(
        phase === '经期中'
          ? `经期中，第 ${cycleDay} 天（${current.start_date} 起）`
          : `${phase}，处于本周期第 ${cycleDay} 天，${nextHint}（上次经期 ${current.start_date}）`,
      )
    } else {
      parts.push(`上次经期 ${current.start_date}`)
    }
  }

  return parts.length > 0 ? parts.join('；') : null
}

export const createTodayCheckin = async (checkinDate: string): Promise<'created' | 'already_checked_in'> => {
  if (!supabase) {
    throw new Error('Supabase 客户端未配置')
  }
  const userId = await requireAuthenticatedUserId()
  const { error } = await supabase.from('checkins').insert({
    user_id: userId,
    checkin_date: checkinDate,
  })
  if (!error) {
    return 'created'
  }

  if (error.code === '23505') {
    return 'already_checked_in'
  }
  throw error
}

export const fetchRecentCheckins = async (limit = 60): Promise<CheckinEntry[]> => {
  if (!supabase) {
    return []
  }
  const userId = await requireAuthenticatedUserId()
  const { data, error } = await supabase
    .from('checkins')
    .select('id,user_id,checkin_date,created_at')
    .eq('user_id', userId)
    .order('checkin_date', { ascending: false })
    .limit(limit)
  if (error) {
    throw error
  }
  return (data ?? []).map((row) => mapCheckinRow(row as CheckinRow))
}

export const fetchCheckinTotalCount = async (): Promise<number> => {
  if (!supabase) {
    return 0
  }
  const userId = await requireAuthenticatedUserId()
  const { count, error } = await supabase
    .from('checkins')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
  if (error) {
    throw error
  }
  return count ?? 0
}

// ----- Diaries -----
