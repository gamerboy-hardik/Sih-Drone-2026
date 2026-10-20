const utcDateTime = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: false, timeZone: 'UTC',
});

const utcTime = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: false, timeZone: 'UTC',
});

export function formatUtcDateTime(value: string | number | Date) {
  return `${utcDateTime.format(new Date(value))} UTC`;
}

export function formatUtcTime(value: string | number | Date) {
  return `${utcTime.format(new Date(value))} UTC`;
}
