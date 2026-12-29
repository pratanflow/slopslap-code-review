'use client';

import { Moon, Sun } from 'lucide-react';
import { Tooltip } from '@/components/affectui/tooltip';
import { Button } from '@/components/ui/button';
import { readTheme, saveTheme } from '@/lib/theme';

export function ThemeToggle() {
  return (
    <Tooltip content="Switch between dark and light" side="bottom">
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label="Switch between dark and light"
        onClick={() => saveTheme(readTheme() === 'dark' ? 'light' : 'dark')}
      >
        {/* The styles choose the icon, because the server does not know the theme. */}
        <Sun aria-hidden className="hidden dark:block" />
        <Moon aria-hidden className="dark:hidden" />
      </Button>
    </Tooltip>
  );
}
