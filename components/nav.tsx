/**
 * The six monitoring screens of the app, in sidebar order, plus the About
 * page (shown apart, below them), with their line icons.
 * Icons are hand-drawn 16x16 SVG strokes so there is no icon-library
 * dependency and they inherit the text colour.
 */
import type { ReactNode } from "react";

export interface NavItem {
  href: string;
  label: string;
  /** One-line description of the screen (for reference; not shown in the UI). */
  description: string;
  icon: ReactNode;
}

const svg = (children: ReactNode) => (
  <svg
    viewBox="0 0 16 16"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Live Floor",
    description: "Real-time health of every table on the floor.",
    icon: svg(
      <>
        <rect x="1.5" y="1.5" width="5.5" height="5.5" />
        <rect x="9" y="1.5" width="5.5" height="5.5" />
        <rect x="1.5" y="9" width="5.5" height="5.5" />
        <rect x="9" y="9" width="5.5" height="5.5" />
      </>,
    ),
  },
  {
    href: "/tables",
    label: "Table Detail",
    description: "Full 15-minute telemetry for a single table, every metric on its own chart.",
    icon: svg(<polyline points="1.5,12 5,7.5 8,10 11.5,4 14.5,6.5" />),
  },
  {
    href: "/incidents",
    label: "Incident Inbox",
    description: "Detected incidents grouped by table and studio, with acknowledge and resolve workflow.",
    icon: svg(
      <>
        <path d="M1.5 9.5h3.5l1 2h4l1-2h3.5" />
        <path d="M3 3.5h10l1.5 6v4h-13v-4z" />
      </>,
    ),
  },
  {
    href: "/tuning",
    label: "Detector Tuning",
    description: "Adaptive per-table baselines, sensitivity controls and false-positive review.",
    icon: svg(
      <>
        <line x1="3" y1="2" x2="3" y2="14" />
        <line x1="8" y1="2" x2="8" y2="14" />
        <line x1="13" y1="2" x2="13" y2="14" />
        <rect x="1.5" y="9" width="3" height="2" fill="currentColor" />
        <rect x="6.5" y="4" width="3" height="2" fill="currentColor" />
        <rect x="11.5" y="7" width="3" height="2" fill="currentColor" />
      </>,
    ),
  },
  {
    href: "/replay",
    label: "Replay Lab",
    description: "Replay recorded telemetry, inject synthetic faults and compare detector versions.",
    icon: svg(
      <>
        <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" />
        <polyline points="2,2 2.5,5 5.5,4.5" />
        <polygon points="7,5.5 10.5,8 7,10.5" fill="currentColor" />
      </>,
    ),
  },
  {
    href: "/forecast",
    label: "Outage Forecast",
    description: "Short-horizon outage risk per table and studio, from leading indicators.",
    icon: svg(
      <>
        <polyline points="1.5,12.5 5,9 8,10.5 10.5,7" />
        <polyline points="10.5,7 14.5,3" strokeDasharray="1.5 1.5" />
        <line x1="1.5" y1="14.5" x2="14.5" y2="14.5" />
      </>,
    ),
  },
];

/** The About page, listed separately at the bottom of the sidebar. */
export const ABOUT_ITEM: NavItem = {
  href: "/about",
  label: "About",
  description: "What PulseDesk is and how it works.",
  icon: svg(
    <>
      <circle cx="8" cy="8" r="6.5" />
      <line x1="8" y1="7" x2="8" y2="11.5" />
      <circle cx="8" cy="4.8" r="0.4" fill="currentColor" />
    </>,
  ),
};
