import { useEffect, useRef } from 'react';
import { AccessibilityInfo, type HostInstance, Platform, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';

/**
 * A result shown where the button that produced it was (Choose a category on the card, Retry analysis on capture). The
 * button is gone, so screen reader and keyboard focus move here instead of jumping to the top of the screen.
 */
export function FocusNote({ message }: { message: string }) {
  const ref = useRef<HostInstance>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (Platform.OS === 'web') (node as unknown as HTMLElement).focus?.();
    else AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
  }, []);
  return (
    <View ref={ref} accessible tabIndex={-1} accessibilityLiveRegion="polite">
      <ThemedText type="smallBold" themeColor="textSecondary">
        {message}
      </ThemedText>
    </View>
  );
}
