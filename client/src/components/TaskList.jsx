import { formatDue, isOverdue, parseDue } from '../format.js';

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

// Open tasks first, then by due date (no due date last), then by priority.
function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    const aDue = a.due ? parseDue(a.due).date.getTime() : Infinity;
    const bDue = b.due ? parseDue(b.due).date.getTime() : Infinity;
    if (aDue !== bDue) return aDue - bDue;
    return (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
  });
}

export default function TaskList({ tasks }) {
  const open = tasks.filter((t) => !t.completed).length;

  return (
    <section className="panel" aria-labelledby="tasks-heading">
      <h2 id="tasks-heading">
        Tasks <span className="count">{open} open</span>
      </h2>

      {tasks.length === 0 ? (
        <p className="empty">No tasks yet. Try “Add a task to call mom tomorrow”.</p>
      ) : (
        <ul className="task-list">
          {sortTasks(tasks).map((task) => {
            const overdue = !task.completed && task.due && isOverdue(task.due);
            return (
              <li key={task.id} className={`task${task.completed ? ' task-done' : ''}`}>
                <span className="task-check" aria-hidden="true">{task.completed ? '✓' : ''}</span>
                <div className="task-body">
                  <span className="task-title">
                    {task.completed && <span className="visually-hidden">Completed: </span>}
                    {task.title}
                  </span>
                  <span className="task-meta">
                    <span className={`tag tag-${task.priority ?? 'medium'}`}>
                      {task.priority ?? 'medium'}
                      <span className="visually-hidden"> priority</span>
                    </span>
                    {task.due && (
                      <span className={overdue ? 'due overdue' : 'due'}>
                        {formatDue(task.due)}
                        {overdue && ' (overdue)'}
                      </span>
                    )}
                  </span>
                  {task.notes && <span className="task-notes">{task.notes}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
