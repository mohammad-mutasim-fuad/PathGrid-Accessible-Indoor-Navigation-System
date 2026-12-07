/**
 * "Skip to …" link: the first thing keyboard users reach on a page. Hidden
 * until focused; moves focus to the element with `targetId` (which needs
 * tabIndex -1) without changing the URL.
 *
 * @param {object} props
 * @param {string} props.targetId
 * @param {React.ReactNode} props.children
 */
export default function SkipLink({ targetId, children }) {
  return (
    <a
      href={`#${targetId}`}
      onClick={(event) => {
        const target = document.getElementById(targetId);
        if (!target) return;
        event.preventDefault();
        target.focus();
        target.scrollIntoView?.({ block: 'start' });
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-xl focus:bg-white focus:px-4 focus:py-3 focus:font-bold focus:text-blue-800 focus:shadow-lg focus:outline-3 focus:outline-blue-700"
    >
      {children}
    </a>
  );
}
