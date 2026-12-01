#import <UIKit/UIKit.h>

// delegate wiring in Objective-C: a controller made its own delegate, and an instance variable declared here
@interface LegacySplitController : UISplitViewController <UISplitViewControllerDelegate>
@end

@interface LegacyFormController : UIViewController <UITextFieldDelegate> {
    UITextField *_nameField;
}
@end
