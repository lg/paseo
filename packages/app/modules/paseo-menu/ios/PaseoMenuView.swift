import ExpoModulesCore
import UIKit

/// One node of the menu tree the engine collects from its `MenuItem`s, as JSON.
struct PaseoMenuNode: Decodable {
  /// "action", "submenu" (a nested menu) or "group" (an inline section, titled or not).
  let kind: String
  let id: String
  let title: String?
  let subtitle: String?
  let systemImage: String?
  /// A PNG data URI drawn at 3x.
  let image: String?
  /// Tints the image like an SF Symbol rather than keeping its own colors.
  let imageTemplate: Bool?
  let checked: Bool?
  let disabled: Bool?
  let destructive: Bool?
  /// Leaves the menu open after the action, for rows that toggle one of several settings.
  let keepsOpen: Bool?
  let children: [PaseoMenuNode]?
}

/// Shows the engine's menu as a UIKit menu. It sits inside the trigger as a layer covering it:
/// for a press it holds a clear button that opens the menu, and for a long press it puts a context
/// menu interaction on the trigger it sits in, so the trigger lifts the way the system's own list
/// rows do and taps still reach it. The JS side gives the long-press layer no pointer events.
public final class PaseoMenuView: ExpoView, UIContextMenuInteractionDelegate {
  let onSelectItem = EventDispatcher()
  let onMenuOpen = EventDispatcher()
  let onMenuClose = EventDispatcher()

  private var nodes: [PaseoMenuNode] = []
  private var menuJSON = ""
  private var trigger = "press"
  private var enabled = true
  private var button: PaseoMenuButton?
  private var contextInteraction: UIContextMenuInteraction?

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = false
    applyTrigger()
  }

  func setMenu(_ json: String) {
    guard json != menuJSON else { return }
    menuJSON = json
    nodes = (try? JSONDecoder().decode([PaseoMenuNode].self, from: Data(json.utf8))) ?? []
    button?.menu = buildMenu()
  }

  private var buttonAccessibilityLabel: String?

  func setButtonAccessibilityLabel(_ label: String?) {
    buttonAccessibilityLabel = label
    button?.accessibilityLabel = label
  }

  func setTrigger(_ value: String) {
    guard value != trigger else { return }
    trigger = value
    applyTrigger()
  }

  func setEnabled(_ value: Bool) {
    enabled = value
    button?.isEnabled = value
    applyTrigger()
  }

  private func applyTrigger() {
    if trigger == "press" && enabled {
      detachInteraction()
      if button == nil {
        let button = PaseoMenuButton(type: .custom)
        button.backgroundColor = .clear
        button.showsMenuAsPrimaryAction = true
        button.keepsMenuOrder()
        button.accessibilityLabel = buttonAccessibilityLabel
        button.onOpen = { [weak self] in self?.onMenuOpen([:]) }
        button.onClose = { [weak self] in self?.onMenuClose([:]) }
        addSubview(button)
        self.button = button
      }
      button?.menu = buildMenu()
      setNeedsLayout()
      return
    }
    button?.removeFromSuperview()
    button = nil
    if trigger == "longPress" && enabled {
      attachInteraction()
    } else {
      detachInteraction()
    }
  }

  private func attachInteraction() {
    guard let host = superview else { return }
    if let interaction = contextInteraction, interaction.view === host { return }
    detachInteraction()
    let interaction = UIContextMenuInteraction(delegate: self)
    host.addInteraction(interaction)
    contextInteraction = interaction
  }

  private func detachInteraction() {
    guard let interaction = contextInteraction else { return }
    interaction.view?.removeInteraction(interaction)
    contextInteraction = nil
  }

  public override func didMoveToSuperview() {
    super.didMoveToSuperview()
    if trigger == "longPress" && enabled && superview != nil {
      attachInteraction()
    } else if superview == nil {
      detachInteraction()
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if let button {
      button.frame = bounds
      // React Native mounts the trigger's views after the button, so keep the button on top.
      bringSubviewToFront(button)
    }
  }

  public override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if let button, subview !== button { bringSubviewToFront(button) }
  }

  // MARK: Context menu

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard enabled, !nodes.isEmpty else { return nil }
    let configuration = UIContextMenuConfiguration(identifier: nil, previewProvider: nil) {
      [weak self] _ in
      self?.buildMenu()
    }
    if #available(iOS 16.0, *) { configuration.preferredMenuElementOrder = .fixed }
    return configuration
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    onMenuOpen([:])
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    onMenuClose([:])
  }

  // MARK: Menu

  private func buildMenu() -> UIMenu {
    PaseoMenuBuilder.menu(nodes) { [weak self] id in self?.onSelectItem(["id": id]) }
  }
}

/// The press menu's button, which reports its menu opening and closing.
final class PaseoMenuButton: UIButton {
  /// Rows read top to bottom as the engine wrote them. UIKit otherwise reverses a menu that opens
  /// upward, so the composer's controls would read bottom-up from the box.
  func keepsMenuOrder() {
    if #available(iOS 16.0, *) { preferredMenuElementOrder = .fixed }
  }

  var onOpen: (() -> Void)?
  var onClose: (() -> Void)?

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willDisplayMenuFor: configuration, animator: animator)
    onOpen?()
  }

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
    onClose?()
  }
}

/// Builds UIKit menus from the engine's node tree.
enum PaseoMenuBuilder {
  static let imageCache = NSCache<NSString, UIImage>()

  static func menu(_ nodes: [PaseoMenuNode], title: String = "", select: @escaping (String) -> Void)
    -> UIMenu
  {
    UIMenu(title: title, children: nodes.compactMap { element($0, select) })
  }

  static func element(_ node: PaseoMenuNode, _ select: @escaping (String) -> Void) -> UIMenuElement? {
    switch node.kind {
    case "submenu":
      let menu = UIMenu(
        title: node.title ?? "",
        image: image(node),
        children: (node.children ?? []).compactMap { element($0, select) }
      )
      if #available(iOS 15.0, *), let subtitle = node.subtitle { menu.subtitle = subtitle }
      return menu
    case "group":
      return UIMenu(
        title: node.title ?? "",
        options: .displayInline,
        children: (node.children ?? []).compactMap { element($0, select) }
      )
    default:
      return action(node, select)
    }
  }

  static func action(_ node: PaseoMenuNode, _ select: @escaping (String) -> Void) -> UIAction {
    var attributes: UIMenuElement.Attributes = []
    if node.disabled == true { attributes.insert(.disabled) }
    if node.destructive == true { attributes.insert(.destructive) }
    if #available(iOS 16.0, *), node.keepsOpen == true { attributes.insert(.keepsMenuPresented) }
    let id = node.id
    let action = UIAction(
      title: node.title ?? "",
      image: image(node),
      attributes: attributes,
      state: node.checked == true ? .on : .off
    ) { _ in
      select(id)
    }
    if #available(iOS 15.0, *), let subtitle = node.subtitle { action.subtitle = subtitle }
    return action
  }

  static func image(_ node: PaseoMenuNode) -> UIImage? {
    if let name = node.systemImage { return UIImage(systemName: name) }
    guard let uri = node.image else { return nil }
    let key = "\(node.imageTemplate == true ? "t" : "o")\(uri)" as NSString
    if let cached = imageCache.object(forKey: key) { return cached }
    guard let comma = uri.firstIndex(of: ","),
      let data = Data(base64Encoded: String(uri[uri.index(after: comma)...])),
      let decoded = UIImage(data: data, scale: 3)
    else { return nil }
    let image = decoded.withRenderingMode(node.imageTemplate == true ? .alwaysTemplate : .alwaysOriginal)
    imageCache.setObject(image, forKey: key)
    return image
  }
}

/// Presents menus for pickers whose trigger is a separate React Native view, from a clear button
/// placed over the trigger for as long as the menu is open.
final class PaseoMenuPresenter {
  static let shared = PaseoMenuPresenter()

  private var button: PaseoMenuButton?
  private var pending: Promise?

  func present(json: String, over anchor: UIView, promise: Promise) {
    finish(nil)
    guard let nodes = try? JSONDecoder().decode([PaseoMenuNode].self, from: Data(json.utf8)) else {
      promise.resolve(nil)
      return
    }
    pending = promise
    let button = PaseoMenuButton(type: .custom)
    button.frame = anchor.bounds
    button.backgroundColor = .clear
    button.showsMenuAsPrimaryAction = true
    button.keepsMenuOrder()
    button.menu = PaseoMenuBuilder.menu(nodes) { [weak self] id in self?.finish(id) }
    button.onClose = { [weak self] in
      // A choice resolves first; give its action the chance before treating this as a dismissal.
      DispatchQueue.main.async { self?.finish(nil) }
    }
    anchor.addSubview(button)
    self.button = button
    // Once the button is in the window, open its menu as a tap on it would.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.button === button else { return }
      if !Self.presentMenu(of: button) { self.finish(nil) }
    }
  }

  /// UIKit has no public call that opens a button's menu, so this uses the one its menu
  /// interaction answers to, and reports false when that is gone.
  private static func presentMenu(of button: UIButton) -> Bool {
    let selector = NSSelectorFromString("_presentMenuAtLocation:")
    guard let interaction = button.contextMenuInteraction, interaction.responds(to: selector),
      let method = class_getInstanceMethod(type(of: interaction), selector)
    else { return false }
    typealias PresentAt = @convention(c) (AnyObject, Selector, CGPoint) -> Void
    let present = unsafeBitCast(method_getImplementation(method), to: PresentAt.self)
    present(interaction, selector, CGPoint(x: button.bounds.midX, y: button.bounds.midY))
    return true
  }

  private func finish(_ id: String?) {
    if let pending {
      self.pending = nil
      pending.resolve(id)
    }
    if let button {
      self.button = nil
      // Removing the button mid-dismissal cuts the menu's animation short.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { button.removeFromSuperview() }
    }
  }
}
