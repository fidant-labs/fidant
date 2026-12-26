/** Whether the page runs on a phone or a tablet, which pauses it while another app is on the screen. A computer keeps an open tab running. */
export const onPhone = () =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
