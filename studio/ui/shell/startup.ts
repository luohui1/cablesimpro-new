// Wait for the target screen to commit and paint behind the startup layer.
export function signalStudioReady(): () => void {
  let next = 0;
  const first = requestAnimationFrame(() => {
    next = requestAnimationFrame(() => {
      window.dispatchEvent(new Event('cable-studio:ready'));
    });
  });
  return () => {
    cancelAnimationFrame(first);
    if (next) cancelAnimationFrame(next);
  };
}
