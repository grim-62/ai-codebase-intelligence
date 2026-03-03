import { useEffect, useRef, useState } from 'react';
import { useStreamingQuery } from '../../hooks/useStreaming';
import ChatInput from './ChatInput.jsx';
import ChatMessage from './ChatMessage.jsx';

function ChatWindow({ repo, disabled }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const messagesEndRef = useRef(null);

  const {
    isStreaming,
    answer,
    sources,
    error,
    startStreaming,
    reset,
  } = useStreamingQuery();

  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [history, answer]);

  const handleSubmit = () => {
    if (!question.trim() || disabled) return;

    const q = question.trim();
    setHistory((prev) => [...prev, { id: Date.now(), role: 'user', content: q }]);
    setQuestion('');
    reset();
    startStreaming(repo._id, q);
  };

  const hasAnswer = answer.trim().length > 0;

  return (
    <div className="flex h-[360px] flex-col gap-3">
      <div className="flex-1 overflow-y-auto pr-1">
        {history.map((msg) => (
          <ChatMessage key={msg.id} role={msg.role}>
            {msg.content}
          </ChatMessage>
        ))}
        {hasAnswer && (
          <ChatMessage role="assistant" sources={sources}>
            {answer}
          </ChatMessage>
        )}
        {error && <p className="mt-2 text-sm text-rose-600 dark:text-rose-300">{error}</p>}
        <div ref={messagesEndRef} />
      </div>
      <ChatInput
        value={question}
        onChange={setQuestion}
        onSubmit={handleSubmit}
        disabled={disabled || isStreaming}
      />
    </div>
  );
}

export default ChatWindow;

