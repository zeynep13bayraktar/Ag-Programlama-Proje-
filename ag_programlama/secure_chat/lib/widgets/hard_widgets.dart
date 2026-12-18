import 'package:flutter/material.dart';

class AppColors {
  static const bg = Color(0xFFE9E4FF);
  static const ink = Color(0xFF1B1340);
  static const coral = Color(0xFFFF6B57);
  static const sun = Color(0xFFFFD84D);
  static const mint = Color(0xFF5FD4B0);
  static const white = Color(0xFFFFFFFF);
}

class HardBox extends StatelessWidget {
  final Widget child;
  final Color color;
  final double radius;
  final EdgeInsets padding;
  final double shadow;

  const HardBox({
    super.key,
    required this.child,
    this.color = AppColors.white,
    this.radius = 16,
    this.padding = EdgeInsets.zero,
    this.shadow = 4,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: AppColors.ink, width: 2.5),
        boxShadow: [
          BoxShadow(color: AppColors.ink, offset: Offset(shadow, shadow)),
        ],
      ),
      child: child,
    );
  }
}

class HardButton extends StatefulWidget {
  final String label;
  final IconData? icon;
  final Color color;
  final VoidCallback onPressed;

  const HardButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.color = AppColors.coral,
  });

  @override
  State<HardButton> createState() => _HardButtonState();
}

class _HardButtonState extends State<HardButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTapDown: (_) => setState(() => _down = true),
      onTapCancel: () => setState(() => _down = false),
      onTapUp: (_) {
        setState(() => _down = false);
        widget.onPressed();
      },
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 80),
        transform: Matrix4.translationValues(_down ? 4 : 0, _down ? 4 : 0, 0),
        child: HardBox(
          color: widget.color,
          shadow: _down ? 0 : 4,
          padding: const EdgeInsets.symmetric(vertical: 15),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (widget.icon != null) ...[
                Icon(widget.icon, color: AppColors.ink, size: 20),
                const SizedBox(width: 8),
              ],
              Text(
                widget.label,
                style: const TextStyle(
                  color: AppColors.ink,
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}