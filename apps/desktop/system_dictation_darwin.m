#import <AppKit/AppKit.h>

int soviff_start_system_dictation(void) {
    return [[NSApplication sharedApplication] sendAction:@selector(startDictation:) to:nil from:nil] ? 1 : 0;
}
