import { Routes, Route } from "react-router";

function HomePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-white">
      <div className="text-center">
        <h1 className="text-2xl font-semibold text-neutral-900">
          Generated App
        </h1>
        <p className="mt-2 text-neutral-500">
          Start a conversation to build this app.
        </p>
      </div>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
    </Routes>
  );
}
