// One stacking scale for the app's layers, lowest to highest. A layer that is
// not in this list (a row's own badge, a dropdown inside a card) uses a small
// local value and never needs to beat any of these.
//
//   content  normal page content
//   nav      the BottomNav hamburger and its backdrop
//   drawer   the BottomNav slide-out panel
//   popover  tooltips and floating panels inside a page (Gantt bars, day sheets)
//   overlay  full-screen overlays and flashes (clock-in confirmation, reactions)
//   modal    centered modals and confirmations
export const Z = {
  content: 0,
  nav: 40,
  drawer: 50,
  popover: 500,
  overlay: 1000,
  modal: 1001,
} as const
