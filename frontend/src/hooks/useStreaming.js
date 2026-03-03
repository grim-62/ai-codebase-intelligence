import { useCallback, useRef, useState } from 'react';

export function useStreamingQuery() {
  const [isStreaming, setIsStreaming] = useState(false);
  const [answer, setAnswer] = useState('');
  const [sources, setSources] = useState([]);
  const [error, setError] = useState('');
  const [timings, setTimings] = useState(null);
  const [contextMeta, setContextMeta] = useState(null);
  const eventSourceRef = useRef(null);

  const reset = useCallback(() => {
    setAnswer('');
    setSources([]);
    setError('');
    setTimings(null);
    setContextMeta(null);
  }, []);

  const startStreaming = useCallback(
    (repoId, question) => {
      reset();
      setIsStreaming(true);

      const url = new URL(
        `/api/repos/${repoId}/query-stream`,
        import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000'
      );
      url.searchParams.set('question', question);

      const es = new EventSource(url.toString());
      eventSourceRef.current = es;

      es.addEventListener('token', (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.token) {
            setAnswer((prev) => prev + data.token);
          }
        } catch {
          // ignore
        }
      });

      es.addEventListener('done', (event) => {
        try {
          const data = JSON.parse(event.data);
          setSources(data.sources || []);
          setTimings(data.timings || null);
          setContextMeta(data.context || null);
        } catch {
          // ignore parse errors
        } finally {
          es.close();
          setIsStreaming(false);
        }
      });

      es.addEventListener('error', (event) => {
        try {
          const data = event.data ? JSON.parse(event.data) : null;
          setError(typeof data === 'string' ? data : 'Streaming error');
        } catch {
          setError('Streaming error');
        } finally {
          es.close();
          setIsStreaming(false);
        }
      });

      es.addEventListener('start', () => {
        // no-op for now
      });
    },
    [reset]
  );

  const stopStreaming = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setIsStreaming(false);
  }, []);

  return {
    isStreaming,
    answer,
    sources,
    error,
    timings,
    contextMeta,
    startStreaming,
    stopStreaming,
    reset,
  };
}

