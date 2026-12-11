import { Link } from 'react-router-dom'

export type DirectoryItem = {
  label: string
  to: string
  detail?: string
  icon?: string
}

export function DirectoryRow({ label, to, detail, icon, current, replace, onClick }: DirectoryItem & {
  current?: boolean
  replace?: boolean
  onClick?: () => void
}) {
  return <Link className="blue-directory-row" to={to} replace={replace}
    aria-current={current ? 'page' : undefined} onClick={onClick}>
    {icon && <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>}
    <span>{label}{detail && <small>{detail}</small>}</span>
    <span className="blue-directory-chevron" aria-hidden="true">›</span>
  </Link>
}
