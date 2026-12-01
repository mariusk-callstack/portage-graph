#import "LegacySync.h"
#import <objc/runtime.h>

NSString *const LegacySyncDidFinishNotification = @"legacy.sync.finished";

@implementation LegacySyncState
@end

@implementation LegacySync
- (instancetype)init {
  self = [super init];
  [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(refresh:) name:@"didSaveProfile" object:nil];
  [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(refresh:) name:UIApplicationDidBecomeActiveNotification object:nil];
  [self.state addObserver:self forKeyPath:@"progress" options:NSKeyValueObservingOptionNew context:nil];
  return self;
}
- (void)finish {
  [[NSNotificationCenter defaultCenter] postNotificationName:LegacySyncDidFinishNotification object:self];
  [self performSelector:@selector(cleanUp) withObject:nil afterDelay:1.0];
  [NSTimer scheduledTimerWithTimeInterval:5 target:self selector:@selector(tick:) userInfo:nil repeats:YES];
}
- (void)forward:(NSString *)name { [[NSNotificationCenter defaultCenter] postNotificationName:name object:nil]; }
- (void)refresh:(NSNotification *)note { }
- (void)cleanUp { }
- (void)tick:(NSTimer *)timer { }
@end

@implementation UIViewController (LegacyTracking)
+ (void)load {
  Method original = class_getInstanceMethod(self, @selector(viewWillAppear:));
  Method swizzled = class_getInstanceMethod(self, @selector(legacy_viewWillAppear:));
  method_exchangeImplementations(original, swizzled);
}
- (void)legacy_viewWillAppear:(BOOL)animated { [self legacy_viewWillAppear:animated]; }
@end
