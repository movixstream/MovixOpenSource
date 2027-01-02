import { AlertTriangle, Bell, Check } from 'lucide-react';
import { Toaster as Sonner } from 'sonner';

const Toaster = ({ ...props }) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      swipeDirections={['top', 'right', 'bottom', 'left']}
      icons={{
        success: <Check className="h-5 w-5" />,
        error: <AlertTriangle className="h-5 w-5" />,
        warning: <AlertTriangle className="h-5 w-5" />,
        info: <Bell className="h-5 w-5" />,
      }}
      toastOptions={{
        classNames: {
          toast:
            'group toast group-[.toaster]:bg-gray-800 group-[.toaster]:text-white group-[.toaster]:border-white/10 group-[.toaster]:shadow-lg group-[.toaster]:rounded-xl',
          success: '[&_[data-icon]]:text-green-400',
          error: '[&_[data-icon]]:text-red-400',
          warning: '[&_[data-icon]]:text-yellow-400',
          info: '[&_[data-icon]]:text-gray-400',
          description: 'group-[.toast]:text-white/60',
          actionButton:
            'group-[.toast]:bg-red-600 group-[.toast]:text-white',
          cancelButton:
            'group-[.toast]:bg-white/10 group-[.toast]:text-white',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
