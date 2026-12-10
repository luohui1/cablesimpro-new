// shadcn/ui Base UI login-03 block (MIT; licenses/shadcn-ui-MIT.txt), with CableSimPro branding and its existing OIDC provider.
// https://github.com/shadcn-ui/ui/blob/c666d3cf934de461faf5ebfb24717cf06ab3bbd5/apps/v4/registry/bases/base/blocks/login-03/page.tsx
// https://github.com/shadcn-ui/ui/blob/c666d3cf934de461faf5ebfb24717cf06ab3bbd5/apps/v4/registry/bases/base/blocks/login-03/components/login-form.tsx
import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { Link } from '@tanstack/react-router';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldSeparator } from '@/components/ui/field';
import { Icon, Spinner } from '@/kit/icon';
import { cn } from '@/lib/utils';
import { StudioBrand } from '@/shell/brand';
import { signalStudioReady } from '@/shell/startup';
import { useAccountAuth } from './auth';

function LoginForm({ className, ...props }: ComponentProps<'div'>) {
  const auth = useAccountAuth();
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState('');
  const connected = auth.config?.enabled === true;
  const signedIn = auth.ready && connected && Boolean(auth.sessionId);
  const failure = launchError || auth.error || auth.callbackError;

  useLayoutEffect(() => {
    if (auth.ready) return signalStudioReady();
  }, [auth.ready]);

  async function startLogin() {
    if (launching || !auth.ready || !connected || signedIn) return;
    setLaunching(true);
    setLaunchError('');
    try { await auth.login(); }
    catch (error) {
      setLaunchError(error instanceof Error ? error.message : '无法打开云端登录服务，请稍后重试。');
      setLaunching(false);
    }
  }

  return (
    <div className={cn('flex flex-col gap-6', className)} {...props}>
      <Card>
        <CardHeader className="text-center">
          <CardTitle><h1 id="studio-login-heading" className="m-0 text-xl font-semibold">登录组织账号</h1></CardTitle>
          <CardDescription>查看组织额度和云端作业</CardDescription>
        </CardHeader>
        <CardContent>
          <form aria-labelledby="studio-login-heading" onSubmit={event => { event.preventDefault(); void startLogin(); }}>
            <FieldGroup>
              {!auth.ready && <Field><FieldDescription role="status" className="text-center">正在读取账号服务配置…</FieldDescription></Field>}
              {auth.ready && !connected && <Alert>
                <Icon name="status/info" />
                <AlertTitle>云端登录不可用</AlertTitle>
                <AlertDescription>{auth.config?.message || auth.error || '请联系管理员检查当前安装的账号服务配置。'}</AlertDescription>
              </Alert>}
              {connected && !signedIn && failure && <Alert variant="destructive">
                <Icon name="status/error" />
                <AlertTitle>无法开始登录</AlertTitle>
                <AlertDescription>{failure}</AlertDescription>
              </Alert>}
              <Field>
                {signedIn ? <Link to="/me" className={buttonVariants({ size: 'lg' })}>
                  打开我的账户 <Icon name="action/arrow-right" data-icon="inline-end" />
                </Link> : <Button type="submit" size="lg" disabled={!auth.ready || !connected || launching}>
                  {launching ? <><Spinner />{auth.desktop ? '请在浏览器中完成登录…' : '正在前往账号服务…'}</> : '前往云端登录'}
                </Button>}
                {launching && auth.desktop && <Button type="button" variant="ghost" onClick={() => void auth.cancelLogin()}>取消登录</Button>}
                <FieldDescription className="text-center">组织账号由管理员创建。</FieldDescription>
              </Field>
              <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">或</FieldSeparator>
              <Field>
                <Link to="/library" className={buttonVariants({ variant: 'outline', size: 'lg' })}>进入本机工作台</Link>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      <FieldDescription className="px-6 text-center">不登录也可使用本机型号库、工程与本地计算。</FieldDescription>
    </div>
  );
}

export function StudioLoginPage() {
  return (
    <div className="studio-account-brand studio-login flex min-h-svh flex-col items-center justify-center bg-muted p-5 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center gap-2 self-center"><StudioBrand /></div>
        <LoginForm />
      </div>
    </div>
  );
}
