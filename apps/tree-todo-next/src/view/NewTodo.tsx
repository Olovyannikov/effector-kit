import { useState, type FormEvent } from 'react';

interface Props {
  label: string;
  placeholder: string;
  onSubmit: (title: string) => void;
}

export function NewTodo({ label, placeholder, onSubmit }: Props) {
  // A purely visual draft: it never leaves this component until submit.
  const [draft, setDraft] = useState('');

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(draft);
    setDraft('');
  };

  return (
    <form className="new-subtask" onSubmit={handleSubmit}>
      <input
        aria-label={label}
        placeholder={placeholder}
        value={draft}
        onChange={event => setDraft(event.target.value)}
      />
    </form>
  );
}
