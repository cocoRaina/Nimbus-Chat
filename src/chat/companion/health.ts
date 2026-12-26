import type { StreamingToolCall } from '../chatRequest'
import type { CompanionServices } from '../companionServices'

export async function health(tc: StreamingToolCall, { supabase, setToolStatus, onPeriodChange }: CompanionServices): Promise<string | undefined> {
  if (tc.function.name === 'delete_period' && supabase) {
    // 删经期：小机记错/记重复了要能删（log_period 只会合并/新增，
    // 改不了记错的 start_date）。按 start_date ±3 天删——正好覆盖
    // 「同一次经期的重复行」+「日期记岔一两天」，又不会误伤相邻的
    // 另一次经期（经期间隔约 28 天）。删完把在册经期摊回给模型，
    // 没匹配到就摊出现有记录让它跟用户核对是哪一次。
    let args: { start_date?: string } = {}
    try {
      args = JSON.parse(tc.function.arguments || '{}') as typeof args
    } catch (jsonError) {
      console.warn('解析 delete_period 参数失败', jsonError)
    }
    const startDate = typeof args.start_date === 'string' ? args.start_date.trim() : ''
    const baseTime = startDate ? new Date(`${startDate}T00:00:00Z`).getTime() : NaN
    if (!startDate || Number.isNaN(baseTime)) {
      return JSON.stringify({ error: 'start_date 缺失或格式不对（要 YYYY-MM-DD）' })
    } else {
      const dayMs = 86400000
      const dMinus = new Date(baseTime - 3 * dayMs).toISOString().slice(0, 10)
      const dPlus = new Date(baseTime + 3 * dayMs).toISOString().slice(0, 10)
      setToolStatus('🩸 查要删的经期记录…')
      const { data: matchRows, error: findErr } = await supabase
        .from('period_tracking')
        .select('id,start_date,end_date,cycle_length,notes')
        .gte('start_date', dMinus)
        .lte('start_date', dPlus)
        .order('start_date', { ascending: false })
      if (findErr) {
        return JSON.stringify({ error: findErr.message })
      } else if (!matchRows || matchRows.length === 0) {
        const { data: recent } = await supabase
          .from('period_tracking')
          .select('start_date,end_date,notes')
          .order('start_date', { ascending: false })
          .limit(6)
        return JSON.stringify({
          ok: false,
          not_found: true,
          queried_start_date: startDate,
          recorded_periods: recent ?? [],
          note: `没找到 ${startDate} 前后 3 天内的经期记录。上面是目前在册的经期——先跟她核对要删的是哪一次，再按那条的开始日期调一次。`,
        })
      } else {
        const ids = (matchRows as Array<{ id?: number }>)
          .map((r) => r.id)
          .filter((id): id is number => typeof id === 'number')
        setToolStatus(`🩸 删除 ${ids.length} 条经期记录…`)
        const { error: delErr } = await supabase.from('period_tracking').delete().in('id', ids)
        if (delErr) {
          return JSON.stringify({ error: delErr.message })
        } else {
          onPeriodChange()
          return JSON.stringify({
            ok: true,
            deleted_count: ids.length,
            deleted: matchRows,
            note: '已删掉上面这些经期记录。如果是记错了日期，现在用 log_period 记一次正确的就好。',
          })
        }
      }
    }
  } else if (tc.function.name === 'get_health_status' && supabase) {
    setToolStatus('🫀 查健康数据…')
    const [healthResult, periodResult] = await Promise.all([
      supabase
        .from('health_data')
        .select('date,sleep_hours,sleep_quality,heart_rate_avg,heart_rate_rest,steps,notes')
        .order('date', { ascending: false })
        .limit(7),
      supabase
        .from('period_tracking')
        .select('id,start_date,end_date,cycle_length,notes,created_at')
        .order('start_date', { ascending: false })
        .limit(3),
    ])
    return JSON.stringify({
      health_data: healthResult.error ? [] : healthResult.data ?? [],
      period_data: periodResult.error ? [] : periodResult.data ?? [],
      note: (!healthResult.data?.length && !periodResult.data?.length)
        ? '暂无健康数据。用户可能未同步 Health Connect，或尚未记录经期。'
        : undefined,
    })
  }
  return undefined
}
