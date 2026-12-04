import { Layout, Avatar, Button, Dropdown, Typography, Space } from 'antd'
import { UserOutlined, LogoutOutlined, WifiOutlined } from '@ant-design/icons'
import { Outlet, useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'

const { Header, Content } = Layout
const { Title } = Typography

const MobileLayout = () => {
  const { usuario, logout } = useAuth()
  const navigate = useNavigate()

  const esOperador = (() => {
    const rol = String(usuario?.rolNombre || usuario?.rol || '').toLowerCase()
    const perfil = String(usuario?.perfil || '').toLowerCase()
    return rol.includes('operador') || perfil === 'operador' || perfil === 'operario' || Number(usuario?.idRol) === 4
  })()

  // Todos los usuarios, incluido el operador, pueden cerrar sesión desde el botón de perfil.
  // El operador vuelve a su propia pantalla de ingreso; los demás, al ingreso general.
  const userMenu = [
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: 'Cerrar Sesión',
      onClick: () => {
        logout()
        navigate(esOperador ? '/operador' : '/login', { replace: true })
      },
    },
  ]

  return (
    <Layout style={{ minHeight: '100vh', background: '#f5f7fa' }}>
      <Header
        style={{
          background: '#1677ff',
          padding: '0 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          position: 'sticky',
          top: 0,
          zIndex: 100,
          boxShadow: '0 2px 6px rgba(22,119,255,0.2)',
        }}
      >
        <Space style={{ minWidth: 0 }}>
          <Link to="/dashboard" style={{ color: 'white' }}>
            <Button type="text" style={{ color: 'white' }}>
              <WifiOutlined />
            </Button>
          </Link>
          <Title level={5} style={{ color: 'white', margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 180 }}>
            {usuario?.nombre || usuario?.usuario_login || 'Móvil'}
          </Title>
        </Space>
        <Space size={8}>
          <Dropdown menu={{ items: userMenu }} placement="bottomRight" trigger={['click']}>
            <div style={{ cursor: 'pointer' }} role="button" aria-label="Menú del perfil">
              <Avatar style={{ backgroundColor: 'white', color: '#1677ff' }} icon={<UserOutlined />}>
                {usuario?.nombre?.charAt(0)}
              </Avatar>
            </div>
          </Dropdown>
        </Space>
      </Header>
      <Content style={{ padding: 12, paddingBottom: 24 }}>
        <Outlet />
      </Content>
    </Layout>
  )
}

export default MobileLayout
