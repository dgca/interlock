// Compile the production helper with a test-only URL observer. No runtime
// switches or test hooks ship in either native executable.
#import <AppKit/AppKit.h>
static NSString *base = @FIXTURE;
static void inject(NSString *phase) {
  NSString *request = [NSString stringWithContentsOfFile:[base stringByAppendingPathComponent:@"request"]
                                               encoding:NSUTF8StringEncoding error:nil];
  NSArray *parts = [request componentsSeparatedByString:@" "];
  if (![parts.firstObject isEqual:phase]) return;
  NSString *target = [base stringByAppendingPathComponent:@"library/runs"];
  if ([parts[1] isEqual:@"leaf"]) target = [target stringByAppendingPathComponent:@RUN_ID];
  NSFileManager *fs = NSFileManager.defaultManager;
  if (![fs moveItemAtPath:target toPath:[target stringByAppendingString:@"-saved"] error:nil]) exit(3);
  if ([parts[2] isEqual:@"link"]) {
    if (![fs createSymbolicLinkAtPath:target withDestinationPath:[base stringByAppendingPathComponent:@"neighbor"] error:nil]) exit(3);
  } else if (![fs createDirectoryAtPath:target withIntermediateDirectories:NO attributes:nil error:nil]) exit(3);
}
@implementation NSURL (Fixture)
- (NSURL *)fixtureReference {
  inject(@"reference");
  return self.fileReferenceURL;
}
- (NSURL *)fixturePath {
  NSURL *path = self.filePathURL;
  inject(@"handoff");
  return path;
}
@end
@interface FixtureWorkspace : NSObject
@end
@implementation FixtureWorkspace
+ (instancetype)sharedWorkspace { return [FixtureWorkspace new]; }
- (BOOL)openURL:(NSURL *)url {
  // Even a swap after the last check must not redirect the reference.
  inject(@"open");
  NSString *value = [NSString stringWithContentsOfURL:[url.filePathURL URLByAppendingPathComponent:@"verified.txt"]
                                             encoding:NSUTF8StringEncoding error:nil];
  if (!url.isFileReferenceURL || ![value isEqual:@"original"]) value = @"wrong directory";
  [value writeToFile:[base stringByAppendingPathComponent:@"received"] atomically:YES encoding:NSUTF8StringEncoding error:nil];
  return [value isEqual:@"original"];
}
@end
#define fileReferenceURL fixtureReference
#define filePathURL fixturePath
#define NSWorkspace FixtureWorkspace
#define OPEN_RUN
#include "../../packages/runtime/native/run-fs.c"
