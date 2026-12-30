"""仅检查服务连通性，不暴露连接信息。"""
from django.db import DatabaseError, connection
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@never_cache
@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(request):
    """数据库暂时不可用时，前端仍能区分 API 与数据库的状态。"""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            ready = cursor.fetchone() == (1,)
    except DatabaseError:
        ready = False
    # 只回数据库引擎类别（如 postgresql），不猜云服务供应商、不暴露连接信息。
    vendor = connection.vendor if isinstance(connection.vendor, str) else ""
    return Response({"database": ready, "database_engine": vendor},
                    status=200 if ready else 503)
