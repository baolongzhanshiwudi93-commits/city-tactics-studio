"""同源账号入口，登录后返回更新过的表单令牌。"""
from django.conf import settings
from django.contrib.auth import login, logout
from django.contrib.auth.forms import AuthenticationForm, UserCreationForm
from django.db import IntegrityError, transaction
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.debug import sensitive_post_parameters
from django.views.decorators.http import require_http_methods
from rest_framework.throttling import AnonRateThrottle


class AccountThrottle(AnonRateThrottle):
    rate = "10/min"


@never_cache
@sensitive_post_parameters()
@require_http_methods(["GET", "POST"])
@csrf_protect
def account(request):
    if request.method == "POST":
        action = request.POST.get("action")
        if action == "logout":
            logout(request)
        elif request.user.is_authenticated:
            return JsonResponse({"detail": "账号状态已改变，请重新打开战术库。"}, status=409)
        elif not AccountThrottle().allow_request(request, None):
            return JsonResponse({"detail": "操作频繁，请稍后再试。"}, status=429)
        elif action == "login":
            form = AuthenticationForm(request, data=request.POST)
            if not form.is_valid():
                return JsonResponse({"detail": "用户名或密码不正确。"}, status=400)
            login(request, form.get_user())
        elif action == "register" and settings.ALLOW_SIGNUP:
            form = UserCreationForm(request.POST)
            if not form.is_valid():
                return JsonResponse({"detail": str(next(iter(form.errors.values()))[0])}, status=400)
            try:
                with transaction.atomic():
                    user = form.save()
            except IntegrityError:
                return JsonResponse({"detail": "用户名已被使用。"}, status=409)
            login(request, user)
        else:
            return JsonResponse({"detail": "此操作未开放。"}, status=400)
    return JsonResponse({
        "username": request.user.get_username() if request.user.is_authenticated else None,
        "csrf": get_token(request), "signup": settings.ALLOW_SIGNUP,
    })
