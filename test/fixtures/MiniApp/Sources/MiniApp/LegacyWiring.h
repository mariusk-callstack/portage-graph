#import <UIKit/UIKit.h>

// delegate wiring in Objective-C: a controller made its own delegate, and an instance variable declared here
@interface LegacySplitController : UISplitViewController <UISplitViewControllerDelegate>
@end

@interface LegacyFormController : UIViewController <UITextFieldDelegate> {
    UITextField *_nameField;
}
@end

// back navigation on a controller a router holds
@interface LegacyCheckoutController : UIViewController
@end

@interface LegacyCartController : UIViewController
@end

@interface LegacyCheckoutRouter : NSObject
@property (nonatomic, weak) LegacyCheckoutController *viewController;
@end

// shown by a handler on the controller it holds: back navigation returns to that controller
@interface LegacyHomeController : UIViewController
@end

@interface LegacyAboutController : UIViewController
@end

@interface LegacyLinkHandler : NSObject
@property (nonatomic, weak) LegacyHomeController *home;
@end
