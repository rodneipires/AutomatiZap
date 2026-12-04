export const CUSTOM_SCHEDULE_ID = 'custom'

export const SCHEDULE_PRESETS = [
  { id: 'hourly', label: 'Uma vez por hora', cron: '0 * * * *' },
  { id: 'twice_daily', label: 'Duas vezes por dia (9h e 18h)', cron: '0 9,18 * * *' },
  { id: 'daily', label: 'Uma vez por dia (9h)', cron: '0 9 * * *' },
  { id: 'weekly', label: 'Uma vez por semana (segunda, 9h)', cron: '0 9 * * 1' },
] as const
