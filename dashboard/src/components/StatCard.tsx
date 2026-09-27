import styles from './StatCard.module.css';

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  color?: 'blue' | 'red' | 'green' | 'orange' | 'default';
}

export default function StatCard({ title, value, subtitle, color = 'default' }: StatCardProps) {
  return (
    <div className={`${styles.card} ${styles[color]}`}>
      <h3 className={styles.title}>{title}</h3>
      <div className={styles.value}>{value}</div>
      {subtitle && <div className={styles.subtitle}>{subtitle}</div>}
    </div>
  );
}
