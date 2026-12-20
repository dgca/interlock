import type { ReactNode } from 'react';
import classes from './EmptyState.module.css';
export function EmptyState({
  title,
  icon,
  description,
  children,
}: {
  title: string;
  icon?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={icon ? classes.inline : classes.empty}>
      {icon && <span aria-hidden="true">{icon}</span>}
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children && <div className={classes.actions}>{children}</div>}
    </div>
  );
}
