#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include "webkit.h"

@interface WKWebView (SoviffResources)
- (pid_t)_webProcessIdentifier;
@end

static void collect(NSView *view, int *ids, int capacity, int *count) {
    if (*count >= capacity) return;
    if ([view isKindOfClass:[WKWebView class]] && [view respondsToSelector:@selector(_webProcessIdentifier)]) {
        pid_t pid = [(WKWebView *)view _webProcessIdentifier];
        if (pid > 0) ids[(*count)++] = pid;
    }
    for (NSView *child in view.subviews) collect(child, ids, capacity, count);
}

int soviffWebProcesses(int *ids, int capacity) {
    if (!NSApp) return 0;
    __block int count = 0;
    void (^read)(void) = ^{
        for (NSWindow *window in NSApp.windows) collect(window.contentView, ids, capacity, &count);
    };
    if ([NSThread isMainThread]) read(); else dispatch_sync(dispatch_get_main_queue(), read);
    return count;
}
