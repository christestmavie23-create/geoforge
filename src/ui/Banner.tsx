import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** Bandeau de consigne affiché pendant un tracé, l'édition de sommets ou un choix sur la carte. */
export function Banner({ icon, title, text, children }: { icon: IconName; title: string; text: ReactNode; children?: ReactNode }) {
  return (
    <div className="banner" role="status">
      <span className="banner-icon">
        <Icon name={icon} size={18} />
      </span>
      <div className="banner-text">
        <strong>{title}</strong>
        <span>{text}</span>
      </div>
      <div className="banner-actions">{children}</div>
    </div>
  )
}
