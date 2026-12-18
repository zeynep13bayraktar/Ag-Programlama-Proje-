import 'package:flutter/material.dart';

/// Ekran dışından (ChatProvider gibi) kullanıcıya kısa bildirim göstermek için.
final GlobalKey<ScaffoldMessengerState> messengerKey =
    GlobalKey<ScaffoldMessengerState>();

/// Ekran dışından (ör. oturum süresi dolunca) yönlendirme yapmak için.
final GlobalKey<NavigatorState> navigatorKey = GlobalKey<NavigatorState>();

void showNotice(String text) {
  messengerKey.currentState
    ?..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}