function Home() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
      <h2 className="text-base font-semibold">Welcome</h2>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        This UI connects to your AI Codebase Intelligence backend. Use the dashboard to ingest
        GitHub repositories, monitor indexing status, and query a repo with a streaming RAG
        experience.
      </p>
    </div>
  );
}

export default Home;

