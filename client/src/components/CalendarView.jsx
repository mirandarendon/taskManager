import { dayKey, dayLabel, formatTime } from '../format.js';

// Sort events by start time, then group them by local calendar day.
function groupByDay(events) {
  const sorted = [...events].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const groups = new Map(); // dayKey -> { date, events[] }
  for (const event of sorted) {
    const start = new Date(event.start);
    const key = dayKey(start);
    if (!groups.has(key)) groups.set(key, { date: start, events: [] });
    groups.get(key).events.push(event);
  }
  return [...groups.entries()];
}

export default function CalendarView({ events }) {
  const today = dayKey(new Date());

  return (
    <section className="panel" aria-labelledby="calendar-heading">
      <h2 id="calendar-heading">
        Calendar <span className="count">{events.length} event{events.length === 1 ? '' : 's'}</span>
      </h2>

      {events.length === 0 ? (
        <p className="empty">No events yet. Try “Lunch with Sam on Friday at noon”.</p>
      ) : (
        <ol className="days">
          {groupByDay(events).map(([key, { date, events: dayEvents }]) => (
            <li key={key} className={key < today ? 'day day-past' : 'day'}>
              <h3 className="day-label">{dayLabel(date)}</h3>
              <ul className="events">
                {dayEvents.map((event) => (
                  <li key={event.id} className="event">
                    <span className="event-time">
                      <time dateTime={event.start}>{formatTime(new Date(event.start))}</time>
                      {' – '}
                      <time dateTime={event.end}>{formatTime(new Date(event.end))}</time>
                    </span>
                    <span className="event-title">{event.title}</span>
                    {event.location && <span className="event-location">{event.location}</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
