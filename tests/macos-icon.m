#import <AppKit/AppKit.h>

static BOOL checkIcon(NSImage *icon, NSInteger size) {
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:nil
        pixelsWide:size pixelsHigh:size bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
        isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [icon drawInRect:NSMakeRect(0, 0, size, size) fromRect:NSZeroRect operation:NSCompositingOperationCopy fraction:1];
    [NSGraphicsContext restoreGraphicsState];

    NSInteger left = 0;
    while (left < size / 2 && [bitmap colorAtX:left y:size / 2].alphaComponent < 0.85) left++;
    NSInteger x = left + (size - 2 * left) / 10;
    NSColor *color = [[bitmap colorAtX:x y:size / 2] colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    if (left > size / 6 || color.redComponent < 0.7 || color.greenComponent < 0.4 || color.blueComponent > 0.4) {
        NSLog(@"Expected yellow near the left edge of the %ldpx app icon, got %@ at x=%ld", size, color, x);
        return NO;
    }
    return YES;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 2;
        NSString *path = [NSURL fileURLWithPath:@(argv[1])].path;
        NSImage *icon = [NSWorkspace.sharedWorkspace iconForFile:path];
        return checkIcon(icon, 64) && checkIcon(icon, 256) ? 0 : 1;
    }
}
