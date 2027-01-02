#import <AppKit/AppKit.h>

static BOOL checkIcon(NSImage *icon, NSInteger size, BOOL layered) {
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:nil
        pixelsWide:size pixelsHigh:size bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
        isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [icon drawInRect:NSMakeRect(0, 0, size, size) fromRect:NSZeroRect operation:NSCompositingOperationCopy fraction:1];
    [NSGraphicsContext restoreGraphicsState];

    NSInteger left = 0;
    while (left < size / 2 && [bitmap colorAtX:left y:size / 2].alphaComponent < 0.85) left++;
    if (!layered && left < size / 16) {
        NSLog(@"Missing Dock padding on the %ldpx app icon", size);
        return NO;
    }
    NSInteger x = left + (size - 2 * left) / 8;
    NSColor *color = [[bitmap colorAtX:x y:x] colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    if (left > size / 6 || color.alphaComponent < 0.95 || MIN(MIN(color.redComponent, color.greenComponent), color.blueComponent) < 0.82) {
        NSLog(@"Expected an ivory tile near the left edge of the %ldpx app icon, got %@ at x=%ld", size, color, x);
        return NO;
    }
    NSInteger darkPixels = 0;
    for (NSInteger i = x; i < size - x; i++) {
        NSColor *pixel = [[bitmap colorAtX:i y:size / 2] colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
        if (pixel.alphaComponent > 0.95 && MAX(MAX(pixel.redComponent, pixel.greenComponent), pixel.blueComponent) < 0.25) darkPixels++;
    }
    if (darkPixels >= size / 6) return YES;
    NSLog(@"Missing dark Ibex mark on the %ldpx app icon", size);
    return NO;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 2;
        NSString *path = [NSURL fileURLWithPath:@(argv[1])].path;
        NSImage *icon = [NSWorkspace.sharedWorkspace iconForFile:path];
        BOOL layered = [NSFileManager.defaultManager fileExistsAtPath:[path stringByAppendingPathComponent:@"Contents/Resources/Assets.car"]];
        return checkIcon(icon, 64, layered) && checkIcon(icon, 256, layered) ? 0 : 1;
    }
}
