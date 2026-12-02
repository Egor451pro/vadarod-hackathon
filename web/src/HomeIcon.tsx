const paths = {
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  back: "M20 12H4m7-7-7 7 7 7",
  check: "m5 12 4 4L19 6",
  flash: "m13 2-8 12h6l-1 8 9-12h-6z",
  creditCard: "M3 5h18v14H3zM3 9h18m-14 6h4",
  chart: "M4 20V4m0 16h16M8 16l4-4 3 2 5-7",
  briefcase: "M3 8h18v12H3zm5 0V4h8v4M3 12h18",
  search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 4 6 6",
  microphone: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8",
  chevron: "m7 10 5 5 5-5",
  chevronRight: "m10 7 5 5-5 5",
  speaker: "M3 9v6h4l5 4V5L7 9zM16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10",
  play: "m9 5 10 7-10 7z",
  settings: "M4 7h16M4 17h16M9 4v6m6 4v6",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0",
  wallet: "M20 8V5H6a3 3 0 0 0 0 6h15v9H6a3 3 0 0 1-3-3V8m18 5h-5a2 2 0 0 0 0 4h5",
  copy: "M8 16H4V4h12v4M8 8h12v12H8z",
  details: "M4 6h16v12H4zM4 10h16M7 14h4",
  document: "M6 3h8l4 4v14H6z M14 3v5h4M9 12h6m-6 4h6",
  pen: "m4 20 4-1L20 7l-3-3L5 16zm10-13 3 3",
  chat: "M4 5h16v11H9l-5 4zm4 5h8",
  outgoing: "M7 17 17 7M7 7h10v10",
  home: "m3 10 9-7 9 7M5 9v12h14V9M10 21v-7h4v7",
  plus: "M12 5v14M5 12h14",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6m0-10h.01",
  mic: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8",
  send: "M12 19V5M5 12l7-7 7 7",
  close: "M18 6 6 18M6 6l12 12",
  spark: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16Z",
  stop: "M6 6h12v12H6z",
  sun: "M12 4v2m0 12v2M4 12h2m12 0h2M6.3 6.3l1.4 1.4m8.6 8.6 1.4 1.4M6.3 17.7l1.4-1.4m8.6-8.6 1.4-1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z",
};

export function HomeIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} fill={name === "stop" ? "currentColor" : undefined} />
    </svg>
  );
}
