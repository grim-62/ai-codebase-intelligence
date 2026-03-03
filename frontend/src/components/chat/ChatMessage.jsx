function ChatMessage({ role, children, sources }) {
  const isUser = role === 'user';

  return (
    <div
      className={[
        'max-w-[90%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed',
        isUser
          ? 'ml-auto bg-slate-900 text-white dark:bg-slate-800'
          : 'mr-auto border border-slate-200 bg-white text-slate-900 shadow-sm dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100',
      ].join(' ')}
    >
      <div>{children}</div>
      {!isUser && sources && sources.length > 0 && (
        <div className="mt-3 border-t border-slate-200 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
          <div className="font-semibold uppercase tracking-wide">Sources</div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {sources.map((src) => (
              <li key={src}>
                <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  {src}
                </code>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default ChatMessage;

