#import <UIKit/UIKit.h>

extern NSString *const LegacySyncDidFinishNotification;

@interface LegacySyncState : NSObject
@property (nonatomic) NSInteger progress;
@end

@interface LegacySync : NSObject
@property (nonatomic, strong) LegacySyncState *state;
- (void)finish;
- (void)refresh:(NSNotification *)note;
@end
