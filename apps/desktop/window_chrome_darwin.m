#import <AppKit/AppKit.h>

static const CGFloat TovvuTrafficLightsLeft = 18;
static const CGFloat TovvuTrafficLightsCenterY = 30;

static void tovvu_layout_traffic_lights(NSWindow *window) {
	if (([window styleMask] & NSWindowStyleMaskFullScreen) != 0) return;
	NSButton *close = [window standardWindowButton:NSWindowCloseButton];
	NSButton *minimize = [window standardWindowButton:NSWindowMiniaturizeButton];
	NSButton *zoom = [window standardWindowButton:NSWindowZoomButton];
	NSView *container = close.superview.superview;
	if (close == nil || minimize == nil || zoom == nil || container == nil) return;
	CGFloat height = TovvuTrafficLightsCenterY * 2;
	NSRect frame = container.frame;
	frame.size.height = height;
	frame.origin.y = NSHeight(window.frame) - height;
	[container setFrame:frame];
	CGFloat pitch = NSMinX(minimize.frame) - NSMinX(close.frame);
	if (pitch <= 0) pitch = 20;
	NSArray<NSButton *> *buttons = @[ close, minimize, zoom ];
	for (NSUInteger i = 0; i < buttons.count; i++) {
		NSButton *button = buttons[i];
		[button setFrameOrigin:NSMakePoint(TovvuTrafficLightsLeft + pitch * i, (height - NSHeight(button.frame)) / 2)];
	}
}

void tovvu_place_traffic_lights(void *handle) {
	NSWindow *window = (__bridge NSWindow *)handle;
	if (window == nil) return;
	tovvu_layout_traffic_lights(window);
	NSArray<NSNotificationName> *names = @[
		NSWindowDidResizeNotification,
		NSWindowDidEndLiveResizeNotification,
		NSWindowDidExitFullScreenNotification,
		NSWindowDidBecomeKeyNotification,
		NSWindowDidResignKeyNotification,
		NSWindowDidChangeBackingPropertiesNotification,
	];
	for (NSNotificationName name in names) {
		[[NSNotificationCenter defaultCenter] addObserverForName:name object:window queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) {
			tovvu_layout_traffic_lights(window);
			dispatch_async(dispatch_get_main_queue(), ^{
				tovvu_layout_traffic_lights(window);
			});
		}];
	}
}
