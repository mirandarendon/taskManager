import { useEffect, useRef } from 'react';

/**
 * Shows destructive actions waiting for approval, each with Yes / Cancel.
 * Nothing is deleted until the user clicks Yes.
 */
export default function ConfirmBox({ pending, onResolve }) {
  const headingRef = useRef(null);

  // When a confirmation appears, move keyboard/screen-reader focus to it so it
  // isn't missed. Focus goes to the heading, NOT the "Yes" button, so pressing
  // Enter can't delete something by accident.
  useEffect(() => {
    if (pending.length > 0) headingRef.current?.focus();
  }, [pending.length]);

  if (pending.length === 0) return null;

  return (
    <section className="confirm" aria-labelledby="confirm-heading" aria-describedby="confirm-desc">
      <h3 id="confirm-heading" ref={headingRef} tabIndex={-1}>
        Confirm {pending.length === 1 ? 'deletion' : `${pending.length} deletions`}
      </h3>
      <p id="confirm-desc" className="confirm-note">This can't be undone.</p>
      <ul>
        {pending.map((item) => (
          <li key={item.id} className="confirm-item">
            <span>{item.description}?</span>
            <span className="confirm-buttons">
              <button
                type="button"
                className="button-danger"
                onClick={() => onResolve(item, true)}
                aria-label={`Yes, ${item.description}`}
              >
                Yes
              </button>
              <button
                type="button"
                className="button-secondary"
                onClick={() => onResolve(item, false)}
                aria-label={`Cancel: ${item.description}`}
              >
                Cancel
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
