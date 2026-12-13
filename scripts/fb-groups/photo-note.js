// osascript -l JavaScript photo-note.js <photo> <copy> <note>
// Writes a copy of a photo with the small note in its bottom right corner (her ruling 24 Nov 2026: every Porch & Party
// post carries "Some photos are touched up or made with AI" on the picture, small and not in the way). The original is
// never changed. Only what macOS ships with; any problem throws, so the runner holds the post.
ObjC.import("AppKit");
function run([src, dest, note]) {
  const data = $.NSData.dataWithContentsOfFile(src); if (data.isNil()) throw new Error("photo not read");
  const rep = $.NSBitmapImageRep.imageRepWithData(data); if (rep.isNil()) throw new Error("not a picture");
  const w = Number(rep.pixelsWide), h = Number(rep.pixelsHigh);
  const out = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(out));
  rep.drawInRect($.NSMakeRect(0, 0, w, h));
  const size = Math.max(14, Math.round(Math.min(w, h) * 0.024)), pad = Math.round(size * 0.6);
  const attrs = $.NSMutableDictionary.alloc.init;
  attrs.setObjectForKey($.NSFont.systemFontOfSizeWeight(size, 0.23), $.NSFontAttributeName);
  attrs.setObjectForKey($.NSColor.whiteColor, $.NSForegroundColorAttributeName);
  const text = $.NSString.stringWithString(note), box = text.sizeWithAttributes(attrs);
  const bw = box.width + 2 * pad, bh = box.height + pad, x = w - bw - pad, y = pad;
  if (x < 0) throw new Error("the note does not fit");
  $.NSColor.colorWithCalibratedWhiteAlpha(0, 0.5).setFill;
  $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(x, y, bw, bh), size * 0.35, size * 0.35).fill;
  text.drawAtPointWithAttributes($.NSMakePoint(x + pad, y + pad / 2), attrs);
  $.NSGraphicsContext.restoreGraphicsState;
  const props = $.NSMutableDictionary.alloc.init; props.setObjectForKey(0.9, $.NSImageCompressionFactor);
  const jpg = out.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, props);
  if (jpg.isNil() || !jpg.writeToFileAtomically(dest, true)) throw new Error("not written");
  return `stamped ${w}x${h}`;
}
