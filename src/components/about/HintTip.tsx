import React, { useId } from 'react';

// Mot souligné en pointillés qui ouvre une bulle d'explication.
//
// Pas de Radix Tooltip ici : il ne s'ouvre pas au toucher. Le mot prend le
// focus (tabIndex), donc un tap sur téléphone l'ouvre aussi bien que le
// survol ou le clavier. La bulle se place au-dessus du plus proche parent
// positionné (`relative`), qui doit être assez large pour la contenir.

interface HintTipProps {
  tip: string;
  children?: React.ReactNode;
}

const HintTip: React.FC<HintTipProps> = ({ tip, children }) => {
  const id = useId();
  return (
    <span
      tabIndex={0}
      aria-describedby={id}
      className="group/tip cursor-help rounded-sm underline decoration-dotted underline-offset-[3px] outline-none focus-visible:bg-white/10"
    >
      {children}
      <span
        id={id}
        role="tooltip"
        className="pointer-events-none absolute inset-x-0 bottom-full z-20 mb-2 translate-y-1 rounded-lg border border-white/10 bg-gray-800 px-3 py-2 text-left text-sm font-normal leading-snug text-white shadow-xl opacity-0 transition-[opacity,transform] duration-150 group-hover/tip:translate-y-0 group-hover/tip:opacity-100 group-focus/tip:translate-y-0 group-focus/tip:opacity-100 motion-reduce:transition-none"
      >
        {tip}
      </span>
    </span>
  );
};

export default HintTip;
