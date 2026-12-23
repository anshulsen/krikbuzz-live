import { Activity, CalendarDays, Menu, Trophy } from 'lucide-react'

const icons = { activity: Activity, calendar: CalendarDays, menu: Menu, trophy: Trophy } as const

export type IconName = keyof typeof icons

export function Icon({ name, className }: { name: IconName; className?: string }) {
  const IconComponent = icons[name]
  return <IconComponent className={className} aria-hidden="true" focusable="false" size={24} strokeWidth={1.8} />
}
